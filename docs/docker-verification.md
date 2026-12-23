# Docker Deployment and Verification Guide (Phase 4)

> **Status: partially executed on Windows 11 + WSL2 Docker Desktop (updated 2026-12-22).**
> The application images were built and the application tier (PostgreSQL,
> Redis, migrations, seed data, web, worker) was verified. Judge0 CE 1.13.1
> server and worker were started for API and Isolate checks:
> authentication, version, configuration, language IDs, network isolation,
> privilege boundaries, and `enable_network` rejection passed. Live execution
> is **BLOCKED**: Isolate cannot create its cgroup or `/box` workspace under
> WSL2, and a direct Python submission ended in `13 Internal Error`. The
> five-language Run/Submit matrix, graded progress, execution-limit, and
> worker-recovery checks were not completed and require a native Linux Docker
> host. The Judge0 server/worker containers were stopped after evidence
> capture; no container, volume, or data was removed. This guide does not
> start Phase 5.

This guide is the repeatable deployment and verification runbook for the full
Phase 4 stack. It covers:

1. Environment preparation and secret generation.
2. Building the `web`, `worker`, and `migrate` images.
3. Starting PostgreSQL, Redis, Judge0 CE, migrations, the worker, and the web app.
4. Health checks, migrations, and optional development seed data.
5. Judge0 CE authentication, configuration, and worker checks.
6. Real execution of Python, C, C++, Java, and JavaScript through the app.
7. Security checks: hidden-test redaction, network isolation, execution limits,
   rate/source limits, and worker recovery.
8. Cleanup, troubleshooting, and a verification record to complete on the host.

The commands below remain the repeatable runbook. Section 11 records the actual
2026-12-21 and 2026-12-22 results: application-tier checks that passed, Judge0
API/security checks that passed, the WSL2 Isolate blocker, checks left unrun,
and the native-Linux-only checks. Any result not recorded as **PASS** is not a
claim of verification.

## Current verification snapshot (2026-12-22)

| Area | Actual status | Evidence / limitation |
| --- | --- | --- |
| Compose configuration and application images | **PASS** | `docker compose config -q` exited `0`; expected 9 services; `web`, `worker`, and `migrate` images are present and in use. |
| Application dependencies | **PASS** | `postgres`, `redis`, `judge0-db`, and `judge0-redis` are running and healthy. |
| Prisma migrations | **PASS** | `migrate` exited `0`; all four migrations are recorded as finished in `_prisma_migrations`. |
| Web health and access controls | **PASS** | `/api/v1/health` returned `200` with database and Redis `up`; `/login` returned `200`; unauthenticated `/api/v1/student/dashboard` returned `401`. |
| Submission worker startup | **PASS** | Worker logs show `worker.started` with queue `code-submissions` and concurrency `4`; container runs as non-root `worker`. |
| Optional development seed | **PASS** | Seed data is present: `3` users, `2` problems, `6` problem templates, `4` test cases (`2` hidden), and `1` assignment. The database has `0` `SubmissionResult` and `0` `StudentProgress` rows. |
| Judge0 CE API, authentication, configuration, and languages | **PASS** | `judge0/judge0:1.13.1` was started for verification; unauthenticated `/version` returned `401`; authenticated `/version` returned `200` `1.13.1`; `/config_info` matched network/callback/limit bounds; all five configured language IDs were present and unarchived. |
| Judge0 CE worker statistics | **FAIL** | `/workers` returned queue `1.13.1` with `available: 0, idle: 0, working: 0` even though two Resque worker processes were running and processed a direct submission. Re-check on native Linux. |
| Judge0 CE API security and network isolation | **PASS** | `enable_network: true` returned `422`; `judge0` network is internal; only `worker` is dual-homed; `web` cannot resolve Judge0 hosts; Judge0 containers are privileged, app containers are not, and no Docker socket is mounted. |
| Live Judge0 Isolate execution | **BLOCKED** | Direct Python submission failed on WSL2: status `13 Internal Error` with `No such file or directory @ rb_sysopen - /box/script.py`; Judge0 worker logged `Failed to create control group /sys/fs/cgroup/memory/box-1/: No such file or directory`. |
| Native Linux Isolate verification | **NOT RUN — BLOCKED** | Windows 11 + WSL2 Docker Desktop cannot validate Judge0 Isolate production compatibility; a native Linux Docker host is required. |
| Automated tests run on 2026-12-22 | **PARTIAL** | Unit tests (`17` files / `159` tests), ESLint, TypeScript, and live authenticated validation checks passed; integration tests, smoke, and production rebuild were not run. |

---

## 1. Stack overview

`docker-compose.yml` defines one project named `college-code-hub`:

| Service | Image / build | Networks | Host port | Compose health check | Notes |
| --- | --- | --- | --- | --- | --- |
| `postgres` | `postgres:17-alpine` | `app` | none | `pg_isready` | Application database; volume `postgres_data` |
| `redis` | `redis:7-alpine` (AOF enabled) | `app` | none | `redis-cli ping` | BullMQ queue and rate limits; volume `redis_data` |
| `migrate` | `docker/web.Dockerfile` target `builder` | `app` | none | none (one-shot) | Runs `npx prisma migrate deploy`; must exit `0` before web/worker start |
| `judge0-db` | `postgres:17-alpine` | `judge0` (internal) | none | `pg_isready` | Dedicated Judge0 database; volume `judge0_postgres_data` |
| `judge0-redis` | `redis:7-alpine` | `judge0` (internal) | none | `redis-cli -a ... ping` | Dedicated Judge0 Redis, password-protected, AOF off |
| `judge0-server` | `judge0/judge0:1.13.1` | `judge0` (internal) | none | none | Privileged (isolate requirement); runs `rails db:create db:migrate db:seed` on boot |
| `judge0-worker` | `judge0/judge0:1.13.1` | `judge0` (internal) | none | none | Privileged; `./scripts/workers` (Resque scheduler + workers) |
| `worker` | `docker/worker.Dockerfile` | `app`, `judge0` | none | none | Non-root BullMQ worker; only service attached to both networks |
| `web` | `docker/web.Dockerfile` target `runner` | `app` | `${APP_PORT:-3000}:3000` | Node `fetch` to `/api/v1/health` | Non-root Next.js standalone server |

Important configuration properties:

- **Only `web` publishes a host port.** PostgreSQL, Redis, the BullMQ worker,
  and all Judge0 CE services are internal-only.
- **Network split:** application services use the `app` network. Judge0 CE
  uses the internal-only `judge0` network (`internal: true`: no host port
  publishing and no outbound route). Only `worker` is dual-homed so it can
  claim queue jobs and call `http://judge0-server:2358`.
- **Judge0 API security:** `AUTHN_TOKEN` is set on the Judge0 server (default
  header `X-Auth-Token`), telemetry and callbacks are disabled, batched
  submissions are enabled, network access is disabled (`ENABLE_NETWORK=false`,
  `ALLOW_ENABLE_NETWORK=false`), and global maximums match application bounds:
  `MAX_CPU_TIME_LIMIT=30`, `MAX_WALL_TIME_LIMIT=60`,
  `MAX_MEMORY_LIMIT=1048576` (KB), `MAX_QUEUE_SIZE=100`.
- **Health checks:** Compose defines health checks for `postgres`, `redis`,
  `judge0-db`, `judge0-redis`, and `web`. There is intentionally no Docker
  health check for `judge0-server`, `judge0-worker`, or `worker`; verify them
  through logs and the API commands in sections 4 and 5.
- **Migrations and seed:** `migrate` runs before `web` and `worker` start
  (`service_completed_successfully`). It uses the builder image, which has the
  Prisma CLI and source needed for migrations and the optional seed.
- **Worker start order:** `worker` waits for `migrate` completion and for
  `judge0-server` to be *started* (not health-checked). If Judge0 is still
  starting, transient failures are retried by BullMQ with exponential backoff.

---

## 2. Prerequisites

Use a **Linux Docker host** (bare metal or a Linux VM). Judge0 CE's `isolate`
sandbox requires Linux namespaces/cgroups and privileged containers; Docker
Desktop on macOS/Windows is not a valid target for this stack.

Required on the host:

- Docker Engine 24+ with Compose v2 (`docker compose version`).
- Permission to run Docker (root, `sudo`, or membership in the `docker` group).
- A Linux kernel that supports Docker containers, cgroups, and privileged
  containers. Validate this with a small smoke container before continuing if
  the host is unfamiliar.
- Free host port `3000`, or another `APP_PORT` set in `.env`. No other stack
  port should be published.
- At least 4 GB RAM (8 GB recommended for Java/C++ compilation and two Judge0
  workers), 2+ CPUs, and 10+ GB free disk for images, volumes, and build cache.
- `curl`, `openssl`, and Node.js 20+ on the host (Node 24 is used by the repo
  and images) for the verification helper in Appendix A.
- An outbound network route while building/pulling images. At runtime only the
  `app` network needs normal Docker bridge networking; the `judge0` network is
  internal.

Operational/security assumptions:

- Judge0 CE runs **privileged** because the isolate sandbox needs it. Run this
  stack on a dedicated or trusted host, keep the host patched, and do not colocate
  untrusted workloads. The Compose file does **not** mount the Docker socket.
- Keep `.env` readable only by the deploying user (`chmod 600 .env`) and never
  commit or print it.
- For production, place a TLS-terminating reverse proxy in front of `web`,
  set `NEXTAUTH_URL` to the public HTTPS URL, and firewall off every port except
  the proxy/web entry point. A reverse proxy is outside the scope of this guide.

---

## 3. Prepare `.env`

From the repository root:

```bash
cp .env.example .env
chmod 600 .env
```

Generate strong values (run each command separately; copy the output into
`.env`):

```bash
openssl rand -hex 32   # NEXTAUTH_SECRET (32+ characters required)
openssl rand -hex 32   # JUDGE0_AUTH_TOKEN
openssl rand -hex 24   # JUDGE0_POSTGRES_PASSWORD
openssl rand -hex 24   # JUDGE0_REDIS_PASSWORD
openssl rand -hex 24   # POSTGRES_PASSWORD (hex avoids URL-encoding issues)
```

Set at least these values in `.env`:

| Variable | Required value / notes |
| --- | --- |
| `NEXTAUTH_URL` | The browser-facing app URL, e.g. `http://localhost:3000` or `https://code.example.edu`. It must match the host/port used in the browser and verification commands. |
| `NEXTAUTH_SECRET` | At least 32 characters; generate a random value. Required by `web` and `worker`. |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_NAME` | Seed bootstrap admin identity. |
| `SEED_ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD` | Seed account passwords. Must be 12–128 characters with uppercase, lowercase, digit, and special character (`passwordSchema`). Replace the example values for any real deployment. |
| `JUDGE0_AUTH_TOKEN` | Required. Sent by `worker` as `X-Auth-Token` and checked by Judge0. |
| `JUDGE0_POSTGRES_PASSWORD` | Required. Dedicated Judge0 database password. |
| `JUDGE0_REDIS_PASSWORD` | Required. Dedicated Judge0 Redis password. |
| `POSTGRES_PASSWORD` | Recommended to change from `postgres`. If it contains URL-reserved characters (`@`, `:`, `/`, `#`, `%`), percent-encode them for the derived `DATABASE_URL` or use a hex password. |
| `APP_PORT` | Optional host port for `web` (default `3000`). |
| `JUDGE0_WORKER_COUNT` | Optional Judge0 worker count (default `2`). |

Notes:

- `docker-compose.yml` **ignores** host `DATABASE_URL`, `TEST_DATABASE_URL`,
  `REDIS_URL`, and `JUDGE0_URL`. It derives internal URLs from
  `POSTGRES_*` and uses `redis://redis:6379` and
  `http://judge0-server:2358`. The `localhost` values in `.env.example` are for
  host/local development (`docker-compose.dev.yml` or local services).
- `web` and `worker` run with `NODE_ENV=production`. The seed script refuses to
  run when `NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=true`; the seed
  command below overrides `NODE_ENV=development` for the one-shot container.
- Validate variable interpolation and Compose syntax without printing secrets:

```bash
docker compose config -q
docker compose config --services
```

`docker compose config -q` must exit `0`. Do not run plain `docker compose config`
in shared terminals/logs because it prints interpolated secrets. Expected
services: `postgres`, `redis`, `migrate`, `judge0-db`, `judge0-redis`,
`judge0-server`, `judge0-worker`, `worker`, `web`.

---

## 4. Build the images

```bash
docker compose build --pull
docker compose images
```

What this does:

- Builds the `migrate` image from `docker/web.Dockerfile` target `builder`
  (Node 24 slim, `npm ci`, Prisma Client, source).
- Builds `web` from target `runner` (Next.js standalone output, non-root
  `nextjs` user, copies Prisma runtime/schema files).
- Builds `worker` from `docker/worker.Dockerfile` (Prisma Client + source,
  non-root `worker` user, entrypoint
  `node node_modules/tsx/dist/cli.mjs src/worker/index.ts`).
- Pulls `postgres:17-alpine`, `redis:7-alpine`, and `judge0/judge0:1.13.1`.

Expected:

- `docker compose build --pull` exits `0` for `migrate`, `web`, and `worker`.
- `.dockerignore` excludes `.env`, `.env.*` (except `.env.example`),
  `node_modules`, `.next`, `.git`, and local data/logs, so secrets are not
  copied into any image.
- Optional clean-build check:
  `docker compose build --no-cache web worker` exits `0`.

If you need to confirm the non-root users and absence of `.env` in images
after building:

```bash
docker compose run --rm --no-deps --entrypoint id web
docker compose run --rm --no-deps --entrypoint id worker
docker compose run --rm --no-deps migrate sh -c 'test ! -e /app/.env && echo "no .env in image"'
```

Expected `id` output shows uid `1001` (`nextjs` for `web`, `worker` for
`worker`), never `uid=0(root)`; the image has no `.env`.

> Image tags for PostgreSQL and Redis are floating `17-alpine` / `7-alpine`
> tags. For reproducible production deployments, pin image digests. Judge0 CE
> is pinned to `1.13.1`.

---

## 5. Start services, run migrations, and optionally seed

Start the infrastructure first so health checks complete before the app tier:

```bash
docker compose up -d postgres redis judge0-db judge0-redis
docker compose ps
```

Wait until `postgres`, `redis`, `judge0-db`, and `judge0-redis` show
`healthy` (Compose checks `pg_isready` / `redis-cli ping` every 5 seconds with
12 retries).

Start the application and Judge0 services (images from section 4):

```bash
docker compose up -d
docker compose ps -a
```

The `migrate` container runs `npx prisma migrate deploy` and exits. `web` and
`worker` start only after `migrate` exits `0`. `judge0-server` runs
`rails db:create db:migrate db:seed` on every boot; the first boot may take a
minute while images initialize databases and seed Judge0 languages.

Check migration completion and status:

```bash
docker compose logs migrate
docker compose ps -a migrate
docker compose run --rm migrate npx prisma migrate status
```

Expected:

- `docker compose ps -a` shows `migrate` as `Exited (0)`.
- On a fresh volume, migrate logs show the four committed migrations applied
  (`init_phase1`, `phase2_lab_management`, `phase3_assignments_and_problems`,
  `phase4_submissions_and_progress`). On a re-run it reports no pending
  migrations.
- `prisma migrate status` reports **4 migrations found** and **Database schema
  is up to date**.

### Optional development seed

The full Compose stack uses `NODE_ENV=production` for `web`/`worker`; run the
seed explicitly in development mode:

```bash
docker compose run --rm -e NODE_ENV=development migrate npm run db:seed
```

Expected output ends with `Seed complete.` and creates:

- Super admin: email `SEED_ADMIN_EMAIL`, password `SEED_ADMIN_PASSWORD`.
- Demo teacher: `teacher@collegecodehub.local`, password `SEED_DEMO_PASSWORD`.
- Demo student: `student@collegecodehub.local`, password `SEED_DEMO_PASSWORD`.
- Published problem `sum-of-digits` ("Sum of Digits", 1000 ms / 65536 KB)
  with templates for all five languages, one **visible** test
  (`12345\n` -> `15\n`) and one **hidden** test (`9080\n` -> `17\n`).
- Published assignment **"Loops and Number Basics"** targeting the demo
  student's batch, containing that problem (20 points).

The seed is idempotent and preserves existing account passwords when re-run. If
the seed fails with a password validation error, update the seed password values
in `.env` to satisfy the 12+ character policy above.

### Judge0 startup logs

```bash
docker compose logs --tail=100 judge0-server judge0-worker worker web
```

Expected:

- `judge0-server`: database setup/seed output and Puma/rails listening on
  `0.0.0.0:2358`.
- `judge0-worker`: Resque scheduler/workers started for the Judge0 queue.
- `worker`: `worker.started` log with the queue name and concurrency.
- `web`: standalone Next.js server started on port `3000`.

If `judge0-worker` restarts while `judge0-server` is still running its initial
migration, wait for `judge0-server` to finish and then run
`docker compose restart judge0-worker`.

---

## 6. Check service health

```bash
docker compose ps
curl -fsS http://localhost:3000/api/v1/health
```

If you changed `APP_PORT`, replace `3000` with that port (or use
`http://localhost:${APP_PORT}/api/v1/health` in a shell where `APP_PORT` is
exported).

Expected HTTP `200` response from `/api/v1/health`:

```json
{
  "data": {
    "status": "ok",
    "timestamp": "2026-...",
    "uptimeSeconds": 12,
    "services": {
      "database": "up",
      "redis": "up"
    }
  }
}
```

If the database or Redis check fails, the endpoint returns HTTP `503` with
`status: "degraded"` and the failing service marked `"down"`.

Expected `docker compose ps` state:

- `postgres`, `redis`, `judge0-db`, `judge0-redis`: `running (healthy)`.
- `web`: `running (healthy)` (the Compose health check polls
  `/api/v1/health` from inside the container).
- `worker`, `judge0-server`, `judge0-worker`: `running`. These three have no
  Compose health check; confirm them with logs and the checks in section 7.
- `migrate`: `exited (0)` when using `docker compose ps -a`.

Unauthenticated API checks:

```bash
curl -sS -o /dev/null -w 'health=%{http_code}\n' http://localhost:3000/api/v1/health   # 200
curl -sS -o /dev/null -w 'dashboard=%{http_code}\n' http://localhost:3000/api/v1/student/dashboard  # 401
curl -sS -o /dev/null -w 'login=%{http_code}\n' http://localhost:3000/login             # 200
```

Expected: health `200`, unauthenticated dashboard API `401`, login page `200`.

Container runtime identity check (admin operations require the Docker CLI):

```bash
docker compose exec -T web id
docker compose exec -T worker id
docker compose exec -T judge0-server id
```

Expected: `web` is `uid=1001(nextjs)` and `worker` is `uid=1001(worker)`.
`judge0-server` and `judge0-worker` are intentionally privileged for isolate;
their image user is defined upstream and is not asserted by this guide. `web`
and `worker` are not privileged.

---

## 7. Verify Judge0 CE internals and network isolation

Run these checks from the `worker` container. It is the only service that can
reach the internal `judge0` network, and it already has `JUDGE0_URL` and
`JUDGE0_AUTH_TOKEN` in its environment.

### 7.1 Authentication, version, config, and Judge0 workers

```bash
docker compose exec -T worker node -e '
const base = process.env.JUDGE0_URL;
const token = process.env.JUDGE0_AUTH_TOKEN;
const headers = { "X-Auth-Token": token };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  // Wait for the Judge0 Rails server to answer authenticated requests.
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(`${base}/version`, { headers });
      if (response.status === 200) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(2000);
  }
  if (!ready) throw new Error("Judge0 did not become ready at " + base);

  const unauthenticated = await fetch(`${base}/version`);
  console.log("unauthenticated /version:", unauthenticated.status);
  if (unauthenticated.status !== 401) process.exitCode = 1;

  const versionResponse = await fetch(`${base}/version`, { headers });
  const version = await versionResponse.text();
  console.log("authenticated /version:", versionResponse.status, JSON.stringify(version));
  if (versionResponse.status !== 200 || version.trim() !== "1.13.1") {
    process.exitCode = 1;
  }

  const config = await (await fetch(`${base}/config_info`, { headers })).json();
  const expectedConfig = {
    enable_network: false,
    allow_enable_network: false,
    enable_callbacks: false,
    max_cpu_time_limit: 30,
    max_wall_time_limit: 60,
    max_memory_limit: 1048576,
    max_queue_size: 100,
  };
  for (const [key, expected] of Object.entries(expectedConfig)) {
    console.log(`config_info.${key}:`, config[key]);
    if (config[key] !== expected) process.exitCode = 1;
  }

  let workers = [];
  for (let attempt = 0; attempt < 15; attempt += 1) {
    workers = await (await fetch(`${base}/workers`, { headers })).json();
    if (Array.isArray(workers) && workers.some((queue) => queue.available > 0)) {
      break;
    }
    await sleep(2000);
  }
  console.log("workers:", JSON.stringify(workers));
  if (!Array.isArray(workers) || !workers.some((queue) => queue.available > 0)) {
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
'
```

Expected:

- Unauthenticated `GET /version` returns **HTTP 401** (Judge0 requires
  `X-Auth-Token` on API routes).
- Authenticated `GET /version` returns **HTTP 200** with body `1.13.1`.
- `config_info.enable_network` is `false`, `allow_enable_network` is `false`,
  `enable_callbacks` is `false`, `max_cpu_time_limit` is `30`,
  `max_wall_time_limit` is `60`, `max_memory_limit` is `1048576`, and
  `max_queue_size` is `100`.
- `/workers` returns a non-empty array with at least one Resque worker
  available (`available > 0`). With `JUDGE0_WORKER_COUNT=2`, expect two
  available workers once startup settles.

### 7.2 Port publishing and network topology

```bash
docker compose port web 3000
docker compose port judge0-server 2358 || true
docker network inspect college-code-hub_judge0 --format 'judge0 internal={{.Internal}}'
docker network inspect college-code-hub_app --format 'app internal={{.Internal}}'
```

Expected:

- `docker compose port web 3000` prints `0.0.0.0:3000` or `[::]:3000` (or the
  configured `APP_PORT` mapping).
- `docker compose port judge0-server 2358` prints no published mapping (or an
  error that there is no published port). It must **not** print a host port.
- `judge0 internal=true`; `app internal=false`.
- A host request to `http://127.0.0.1:2358/version` must fail (connection
  refused). Judge0 has no host ingress.

### 7.3 Only `worker` can reach Judge0 (and Judge0 cannot be reached from `web`)

From `worker`, confirm it can resolve the internal hosts:

```bash
docker compose exec -T worker sh -c 'getent hosts judge0-server judge0-db judge0-redis postgres redis'
```

Expected: all five names resolve.

From `web`, confirm Judge0 services are unreachable. This script exits non-zero
if any target answers:

```bash
docker compose exec -T web node -e '
const targets = [
  "http://judge0-server:2358/version",
  "http://judge0-db:5432",
  "http://judge0-redis:6379",
];
(async () => {
  for (const url of targets) {
    try {
      const response = await fetch(url);
      console.error("UNEXPECTED reachable:", url, response.status);
      process.exitCode = 1;
    } catch (error) {
      console.log("blocked:", url, error.cause?.code ?? error.message);
    }
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
'
```

Expected: all three fail to resolve (`ENOTFOUND` / `EAI_AGAIN`), and the command
exits `0`. `web` is attached only to `app`; it cannot resolve or reach any
`judge0-*` host.

Similarly, Judge0 services must not reach `postgres` or `redis` on `app`; they
are only on the internal `judge0` network.

### 7.4 Judge0 rejects network-enabled submissions

Even if a caller bypasses the app, Judge0 must reject a submission requesting
network access:

```bash
docker compose exec -T worker node -e '
const base = process.env.JUDGE0_URL;
const token = process.env.JUDGE0_AUTH_TOKEN;
(async () => {
  const response = await fetch(`${base}/submissions?base64_encoded=false&wait=true`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Auth-Token": token },
    body: JSON.stringify({
      source_code: "print(1)",
      language_id: 71,
      enable_network: true,
      cpu_time_limit: 1,
      wall_time_limit: 2,
      memory_limit: 65536,
    }),
  });
  const body = await response.text();
  console.log("enable_network=true:", response.status, body);
  if (response.status !== 422 || !body.includes("enabling network is not allowed")) {
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
'
```

Expected: **HTTP 422** with a body containing
`enabling network is not allowed`. A normal app execution always sends
`enable_network: false`, so it is not rejected.

### 7.5 Judge0 Redis password and container privilege boundary

```bash
docker compose exec -T judge0-redis sh -c 'redis-cli ping'
docker compose exec -T judge0-redis sh -c 'redis-cli -a "$JUDGE0_REDIS_PASSWORD" --no-auth-warning ping'
docker compose exec -T redis redis-cli ping
docker inspect "$(docker compose ps -q judge0-server)" --format 'judge0-server privileged={{.HostConfig.Privileged}}'
docker inspect "$(docker compose ps -q judge0-worker)" --format 'judge0-worker privileged={{.HostConfig.Privileged}}'
docker inspect "$(docker compose ps -q worker)" --format 'worker privileged={{.HostConfig.Privileged}}'
docker inspect "$(docker compose ps -q web)" --format 'web privileged={{.HostConfig.Privileged}}'
```

Expected:

- `judge0-redis` without the password returns `NOAUTH Authentication required.`
- `judge0-redis` with the password returns `PONG`.
- Application `redis` returns `PONG` (it is not exposed to the host and is on
  the private `app` network).
- `judge0-server` and `judge0-worker`: `privileged=true` (required by
  isolate). `worker` and `web`: `privileged=false`.
- The Compose files do not mount `/var/run/docker.sock` into any container.

---

## 8. Test real Judge0 execution for all five languages

The end-to-end path is:

`browser/API` -> `web` -> BullMQ job in Redis -> `worker` -> `judge0-server`
-> `judge0-worker`/isolate -> result -> `web` -> student.

Only the `worker` talks to Judge0; the web process never executes code.
Before running these checks, complete the seed in section 5. The seeded
student can see `sum-of-digits` through the assignment "Loops and Number
Basics".

### 8.1 Browser check (optional visual confirmation)

1. Open `http://localhost:3000/login`.
2. Sign in as `student@collegecodehub.local` with `SEED_DEMO_PASSWORD`.
3. Open **Loops and Number Basics** -> **Sum of Digits**.
4. Run the solution in the workspace for **Python**, **C**, **C++**, **Java**,
   and **JavaScript**. For the sample test (`12345`) each language should show
   **Accepted**, stdout `15`, and one visible test result. The hidden test
   count should be `1`, and hidden input/output must not be displayed.
5. Click **Submit** with a correct Python solution. The submission should show
   **Accepted** with 2/2 tests; the hidden result should show only
   order/verdict/time/memory metadata, and the top-level result should not
   expose stdout/stderr for the graded submission.

Default limits: **10 Run requests per 60 seconds** and **5 Submit requests per
60 seconds**, per user. Source code is limited to 65,536 characters and custom
input to 10,000 characters. If you exhaust a limit, wait for the `Retry-After`
interval before retrying.

### 8.2 Automated authenticated API check

Copy the Node helper from [Appendix A](#appendix-a-api-verification-helper) to
`/tmp/verify-phase4.mjs` on the Docker host (Node 20+; no npm dependencies).
Then export the app URL and demo student credentials. The password is
`SEED_DEMO_PASSWORD` from `.env`:

```bash
export BASE_URL="http://localhost:3000"   # use APP_PORT / NEXTAUTH_URL if different
export STUDENT_EMAIL="student@collegecodehub.local"
read -rsp "Student password (SEED_DEMO_PASSWORD from .env): " STUDENT_PASSWORD
echo
export STUDENT_PASSWORD
```

Run the five-language matrix and graded submission:

```bash
node /tmp/verify-phase4.mjs
```

Expected output (values such as time/memory vary):

```text
Problem sum-of-digits (<uuid>), assignment <uuid>
== Five-language Run matrix (visible sample 12345 -> 15) ==
PYTHON run: status=ACCEPTED passed=1/1 timeMs=... memoryKb=...
C run: status=ACCEPTED passed=1/1 timeMs=... memoryKb=...
CPP run: status=ACCEPTED passed=1/1 timeMs=... memoryKb=...
JAVA run: status=ACCEPTED passed=1/1 timeMs=... memoryKb=...
JAVASCRIPT run: status=ACCEPTED passed=1/1 timeMs=... memoryKb=...
== Graded Submit (visible + hidden tests) ==
PYTHON submit: status=ACCEPTED passed=2/2 timeMs=... memoryKb=...
Workspace progress: SOLVED | hidden tests redacted: 1
```

The helper asserts for every language:

- HTTP `201` creation, then polling reaches a terminal status.
- Run verdict `ACCEPTED`, `isRunOnly: true`, `stdout === "15\n"`, and
  `passedTests === 1`, `totalTests === 1` (the visible sample is evaluated by
  Judge0 with `expected_output`).
- For the graded Python Submit: verdict `ACCEPTED`, `passedTests === 2`,
  `totalTests === 2`, hidden result (order 2) exposes only
  `order`, `verdict`, `executionTimeMs`, `memoryKb` (no `stdout`, `stderr`, or
  `testCaseId`), and the graded top-level `stdout`/`stderr` are `null`.
- Workspace API returns `hiddenTestCount: 1`, exactly one visible test, no
  hidden test content (`9080` or `"17\n"`), and progress `SOLVED` after the
  accepted Submit.

The `verify-phase4.mjs` helper logs in through Auth.js (CSRF token, credentials
callback, session cookie) and sends `Origin` plus `Content-Type: application/json`
on mutating student API calls. It relies on Judge0 language IDs from the worker
environment: Python `71` (3.8.1), C `50` (GCC 9.2.0), C++ `54` (GCC 9.2.0),
Java `62` (OpenJDK 13.0.1), and JavaScript `63` (Node.js 12.14.0). These are
the language versions bundled in `judge0/judge0:1.13.1`.

> **Rate-limit note:** The default `matrix` mode uses 5 Run requests and 1
> Submit request. The `limits` mode in section 9.3 uses 6 Run requests. Wait at
> least 60 seconds between the matrix and `limits` modes (or run them in
> separate 60-second windows) so the per-user Run quota is not exhausted
> mid-check.

### 8.3 Optional smoke test on a host deployment

`npm run smoke` (see `README.md`) exercises the full HTTP surface, including
the Phase 4 student pages/APIs and hidden-test leakage guards. It requires
`DATABASE_URL`, `REDIS_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`,
`SEED_ADMIN_*`, and `SEED_DEMO_PASSWORD` on the host, plus a running server and
seeded database. With `SMOKE_LIVE_EXECUTION=true` and a running worker plus
Judge0, it also runs a live Python, C, C++, Java, and JavaScript program and
polls each to `ACCEPTED`.

The full Compose stack does **not** publish PostgreSQL/Redis to the host and
does not define a `smoke` service. Running `npm run smoke` from the host against
Compose would therefore point at the wrong database unless separately
configured; the `migrate` builder image has the source and tooling but its
Compose service is not wired with `REDIS_URL`/`NEXTAUTH_SECRET`/`SMOKE_BASE_URL`.
Use the authenticated API helper above for Compose verification, or run
`npm run smoke` against a host deployment (for example the development-services
workflow in `README.md`). Do not claim the smoke test ran inside Compose unless
you actually arrange and run an equivalent container with those environment
variables.

---

## 9. Security and reliability verification

Run this section after the seed and the five-language matrix. Some commands
create real demo-student submissions/progress rows; use
`docker compose down -v` (destructive) when you want a clean slate.

### 9.1 Hidden test protection

The helper checks the student-facing API responses for hidden-test redaction.
Verify the server-side data as well:

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
SELECT p.slug, tc."order", tc."isHidden", tc.input, tc."expectedOutput"
FROM "TestCase" tc
JOIN "Problem" p ON p.id = tc."problemId"
WHERE p.slug = 'sum-of-digits'
ORDER BY tc."order";
SQL
```

Expected: two rows exist server-side. Order 1 is visible (`12345\n` -> `15\n`);
order 2 is hidden (`isHidden = true`, `9080\n` -> `17\n`). Students must never
receive the hidden row from workspace/assignment APIs.

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
SELECT COUNT(*) AS hidden_results,
       COUNT(*) FILTER (WHERE "stdout" IS NOT NULL OR "stderr" IS NOT NULL) AS hidden_with_output
FROM "SubmissionResult"
WHERE "isHiddenSnapshot" = true;
SQL
```

Expected after the graded Submit in section 8: `hidden_results >= 1` and
`hidden_with_output = 0`. Hidden output is discarded at write time and is never
stored in `SubmissionResult`.

Also verify that hidden inputs/expected outputs and submitted source snippets do
not appear in application logs:

```bash
docker compose logs web worker | grep -F '9080' || echo 'no hidden test content in logs'
docker compose logs web worker | grep -F 'verification-runtime-error' || echo 'no source content in logs'
```

Expected: both commands print the `no ...` message (no matches).

Ownership/IDOR check: the demo student can read only their own submissions.
`GET /api/v1/student/submissions/<id>` for a foreign student's ID returns `404`
(ownership is filtered in the query); a teacher calling the student-only API
returns `403`. Integration tests cover these cases
(`tests/integration/student-submissions-api.test.ts`).

### 9.2 Network isolation

The checks in section 7 cover the required evidence:

- Only `web` publishes a host port; Judge0, PostgreSQL, and Redis are not
  reachable from the host.
- `judge0` is an internal network (`internal: true`); only `worker` is
  attached to both `app` and `judge0`.
- `web` cannot resolve or reach `judge0-server`, `judge0-db`, or
  `judge0-redis`.
- Judge0 rejects `enable_network: true` with HTTP `422`; app submissions always
  send `enable_network: false`.
- Judge0 containers are privileged for isolate; `web` and `worker` are
  non-root and not privileged; no Docker socket is mounted.
- The `limits` mode below verifies from inside a real submission that outbound
  network connections fail (`network-blocked:` output).

Example network membership confirmation:

```bash
docker inspect "$(docker compose ps -q web)" --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}'
docker inspect "$(docker compose ps -q worker)" --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}'
docker inspect "$(docker compose ps -q judge0-server)" --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}'
```

Expected: `web` lists only the `app` network; `worker` lists both the `app` and
`judge0` networks; `judge0-server` lists only the `judge0` network (Compose
network names end in `_app` / `_judge0`).

### 9.3 Execution limits

For each Judge0 call, `src/server/judge0/client.ts` sends:

- `cpu_time_limit = max(0.1, timeLimitMs / 1000)` — seeded problem: `1.0s`.
- `wall_time_limit = max(cpu_time_limit + 1, cpu_time_limit * 2)` — `2.0s`.
- `memory_limit = max(2048, memoryLimitKb)` — seeded problem: `65536` KB.
- `max_processes_and_or_threads = 30`, `max_file_size = 1024` KB.
- `enable_network = false`.
- Polling every 500 ms up to 120 attempts (60 s), HTTP request timeout 15 s,
  and output truncation at 10,000 characters plus `...[output truncated]`.

Compose aligns Judge0's allowed maximums with the app's validation bounds
(`MAX_CPU_TIME_LIMIT=30`, `MAX_WALL_TIME_LIMIT=60`,
`MAX_MEMORY_LIMIT=1048576`), verified through `config_info` in section 7.1.

After waiting at least 60 seconds since the five-language matrix (Run quota),
run the failure/limit checks:

```bash
node /tmp/verify-phase4.mjs limits
```

Expected output:

- **Compilation error (C)**: verdict `COMPILATION_ERROR` with non-empty
  `compileOutput`.
- **Runtime error (Python raise)**: verdict `RUNTIME_ERROR`.
- **Time limit (Python infinite loop)**: verdict `TIME_LIMIT_EXCEEDED` within a
  few seconds (near the 2 s wall limit), not a 60 s polling timeout.
- **Network blocked (Python socket connect)**: verdict `ACCEPTED` with stdout
  starting `network-blocked:` and never `network-enabled`.
- **Memory limit (Python 200 MB allocation)**: terminated with
  `RUNTIME_ERROR` (expected cgroup OOM mapping) or `MEMORY_LIMIT_EXCEEDED`;
  never `ACCEPTED`.
- **Output truncation (15,000 `A` characters)**: verdict `ACCEPTED` with
  stdout truncated to 10,000 characters plus `\n...[output truncated]`.

Known Judge0 CE 1.13.1 limitation: isolate cgroup OOM kills are reported as
Runtime Error (Judge0 status 12), not a distinct memory-exceeded status. That
is why the app's `MEMORY_LIMIT_EXCEEDED` mapping remains defensive and the
memory check accepts `RUNTIME_ERROR`. Do not require a distinct
`MEMORY_LIMIT_EXCEEDED` verdict from a real memory-violating program.

### 9.4 CSRF, content-type, size limits, and rate limits

Validation checks (no Judge0 jobs are enqueued):

```bash
node /tmp/verify-phase4.mjs validation
```

Expected results:

| Check | Expected HTTP | Expected error code |
| --- | --- | --- |
| Missing `Origin`/`Referer` on Run | `403` | `CSRF_ORIGIN_MISSING` |
| Cross-site `Origin: https://evil.example` | `403` | `CSRF_ORIGIN_MISMATCH` |
| `Content-Type: text/plain` | `415` | `UNSUPPORTED_MEDIA_TYPE` |
| Source code 70,000 characters (> 65,536) | `422` | `VALIDATION_ERROR` |
| Custom input 10,001 characters (> 10,000) | `422` | `VALIDATION_ERROR` |

Rate-limit check (run **last**, after at least 60 seconds with no other Run
calls; this deliberately exhausts the 10-runs-per-60-seconds quota for the
demo student):

```bash
sleep 60
node /tmp/verify-phase4.mjs rate
```

Expected:

- Runs 1–10 return HTTP `201`.
- Run 11 returns HTTP `429` with `error.code = "RATE_LIMITED"` and a numeric
  `Retry-After` header. Wait that many seconds before further Run testing.
- Submit requests have a separate limit of 5 per 60 seconds.

### 9.5 Worker recovery

Queue defaults in Compose: 3 attempts, exponential backoff starting at 2,000 ms,
job ID = submission ID (payload contains only the submission ID), worker
concurrency 4, stale-row sweep every 60,000 ms, and stuck timeout 600,000 ms.

**A. Queued job survives a stopped/restarted worker**

```bash
docker compose stop worker
SUBMISSION_ID="$(node /tmp/verify-phase4.mjs submit-one)"
echo "submission=$SUBMISSION_ID"
sleep 3
node /tmp/verify-phase4.mjs status "$SUBMISSION_ID"
docker compose start worker
node /tmp/verify-phase4.mjs poll "$SUBMISSION_ID"
```

Expected:

- `submit-one` prints only the new submission UUID while the worker is stopped.
- `status` prints `PENDING` (the job is persisted in Redis; web returns a
  PENDING submission rather than failing).
- After `docker compose start worker`, `poll` follows the status to
  `ACCEPTED` with `passed=1/1`. `docker compose logs worker` includes
  `worker.started`.
- `docker compose stop worker` logs `worker.shutting_down` (SIGTERM graceful
  shutdown path).

**B. Judge0 outage retries, then ends in `SYSTEM_ERROR`, and recovers**

```bash
docker compose stop judge0-server
FAIL_ID="$(node /tmp/verify-phase4.mjs submit-one)"
node /tmp/verify-phase4.mjs poll "$FAIL_ID" SYSTEM_ERROR
docker compose logs --tail=100 worker | grep -E 'worker\.judge_submission\.(retry|system_error)'
```

Expected:

- The worker retries the transient Judge0 connection failure with exponential
  backoff (worker logs show two `worker.judge_submission.retry` entries for
  attempts 1 and 2, then `worker.judge_submission.system_error`).
- `poll` prints final status `SYSTEM_ERROR`; the submission is terminal and is
  not silently left `PENDING`/`RUNNING`.

Start Judge0 again, wait for it to answer authenticated requests, then verify a
new run succeeds:

```bash
docker compose start judge0-server
until docker compose exec -T worker node -e 'fetch(process.env.JUDGE0_URL + "/version", { headers: { "X-Auth-Token": process.env.JUDGE0_AUTH_TOKEN } }).then((r) => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))'; do
  echo "waiting for Judge0..."
  sleep 2
done
RECOVERED_ID="$(node /tmp/verify-phase4.mjs submit-one)"
node /tmp/verify-phase4.mjs poll "$RECOVERED_ID"
```

Expected: the new submission reaches `ACCEPTED` with `passed=1/1`.

**C. Stale `RUNNING` rows are reaped as `SYSTEM_ERROR`**

This uses a shortened stuck timeout (minimum 30 s) so the check finishes
quickly. First stop the worker and create a queued submission, then age and
mark it `RUNNING` directly in the database:

```bash
docker compose stop worker
STUCK_ID="$(node /tmp/verify-phase4.mjs submit-one)"
echo "stuck submission=$STUCK_ID"
export STUCK_ID
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<SQL
UPDATE "Submission"
SET status = 'RUNNING',
    "submittedAt" = now() - interval '40 minutes',
    "startedAt" = now() - interval '40 minutes'
WHERE id = '$STUCK_ID';
SELECT id, status, "startedAt" FROM "Submission" WHERE id = '$STUCK_ID';
SQL
```

Start the worker with a 30 s stuck timeout and 5 s sweep interval:

```bash
SUBMISSION_STUCK_TIMEOUT_MS=30000 SUBMISSION_SWEEP_INTERVAL_MS=5000 docker compose up -d --force-recreate worker
sleep 10
node /tmp/verify-phase4.mjs status "$STUCK_ID"
docker compose logs --tail=50 worker | grep -E 'worker\.(stuck_submissions_reaped|started)'
```

Expected:

- `status` prints `SYSTEM_ERROR`.
- Worker logs include `worker.started` and `worker.stuck_submissions_reaped`
  (count 1). The row has `stdout`/`stderr` cleared, `passedTests = 0`, and a
  `completedAt` timestamp.
- The sweep only reaps rows whose `startedAt` is older than the configured
  threshold; fresh `RUNNING` rows are untouched. Stale rows become
  `SYSTEM_ERROR` (they are not automatically requeued); the student can submit
  again.
- A forcibly killed worker (`docker compose kill worker`) leaves an in-flight
  row `RUNNING` until the sweep threshold passes; graceful `SIGTERM`
  (`docker compose stop worker`) lets the active BullMQ job finish first.

Restore the default worker timeout/sweep values afterward:

```bash
docker compose up -d --force-recreate worker
docker compose logs --tail=20 worker
```

Expected: `worker.started` with default environment (`SUBMISSION_STUCK_TIMEOUT_MS=600000`,
`SUBMISSION_SWEEP_INTERVAL_MS=60000`).

---

## 10. Cleanup and troubleshooting

### 10.1 Stop and clean up

Stop containers but keep named volumes and `.env`:

```bash
docker compose stop
```

Remove containers and the project networks while keeping named volumes
(`postgres_data`, `redis_data`, `judge0_postgres_data`, and the Judge0 Redis
data volume if present):

```bash
docker compose down
```

Destructive reset: removes all containers, networks, **and named volumes**
(application and Judge0 PostgreSQL/Redis data, including submissions and
progress):

```bash
docker compose down -v
```

Remove locally built images as well:

```bash
docker compose down --rmi local -v
```

Host-side cleanup:

```bash
rm -f /tmp/verify-phase4.mjs
unset STUDENT_PASSWORD BASE_URL STUDENT_EMAIL
```

Keep `.env` out of version control and remove it from the host if it is no
longer needed.

### 10.2 Troubleshooting

| Symptom | What to check | Resolution |
| --- | --- | --- |
| `docker compose build` fails | Build output with `docker compose build --progress plain`, host disk/RAM, outbound registry access, and `.dockerignore` exclusions. Never paste `.env` or build logs containing secrets into tickets. | Fix the reported stage/dependency problem and rebuild. A clean build is `docker compose build --no-cache web worker`. |
| `migrate` exits non-zero or `web`/`worker` never start | `docker compose ps -a migrate`, `docker compose logs migrate`, `docker compose logs postgres`, and `docker compose run --rm migrate npx prisma migrate status`. | Confirm `postgres` is healthy. If `POSTGRES_PASSWORD` contains `@`, `:`, `/`, `#`, or `%`, use a URL-safe hex password or percent-encode it for the derived URL, then recreate the affected containers. |
| `web` is unhealthy | `docker compose logs --tail=100 web`, `curl -i http://localhost:${APP_PORT:-3000}/api/v1/health`, and `docker compose ps`. Check `NEXTAUTH_SECRET` length (`>= 32`) and database/Redis health. | Fix the failing dependency or environment value, then `docker compose up -d --force-recreate web`. |
| `worker` restarts or never logs `worker.started` | `docker compose logs --tail=100 worker`; verify `migrate` exited `0`, `redis` is healthy, and `worker` uses the internal `DATABASE_URL`/`REDIS_URL`. | Correct the dependency or environment, then `docker compose up -d --force-recreate worker`. The container command is `node node_modules/tsx/dist/cli.mjs src/worker/index.ts` as non-root `worker`. |
| Login loops back, CSRF fails, or session is missing | Confirm `NEXTAUTH_URL` matches the exact origin/port used in the browser and helper (`http://localhost:3000` or the configured `APP_PORT`/proxy HTTPS URL). Wait out login rate limits (`20` per IP and `10` per email per 5 minutes) and the 15-minute lockout after 5 failed attempts. | Set `NEXTAUTH_URL` consistently, recreate `web`/`worker`, and use the seeded password that satisfies the 12+ character policy. A TLS reverse proxy is outside this guide's scope. |
| Judge0 `/version` is `401` even with the helper's header | Compare `JUDGE0_AUTH_TOKEN` in `.env` with the Judge0 server's `AUTHN_TOKEN`; both Compose services read the same `.env` value. Do not print either token. | Recreate `judge0-server` and `judge0-worker` after fixing `.env`. Unauthenticated `401` is expected; authenticated `401` is a token mismatch. |
| `judge0-server` boots slowly or restarts during database setup | `docker compose logs --tail=150 judge0-server judge0-db`; wait for `judge0-db` health and the `rails db:create db:migrate db:seed` boot step. | If Judge0's Rails migrations fail specifically against PostgreSQL 17, note that upstream Judge0 CE 1.13.1 Compose pins `postgres:16.2` and `redis:7.2.4` while this stack uses `postgres:17-alpine`/`redis:7-alpine`. That compatibility is unverified here; pinning `judge0-db` to `postgres:16-alpine` is the fallback to test. Docker Desktop/WSL is not a supported target for isolate. |
| `judge0-worker` restarts or `/workers` shows no available worker | `docker compose logs --tail=100 judge0-worker judge0-server`; check `JUDGE0_WORKER_COUNT` and that containers are privileged. | Wait until `judge0-server` is serving requests, then `docker compose restart judge0-worker`. Re-run section 7.1. |
| Run/Submit returns `503 SUBMISSION_QUEUE_UNAVAILABLE` | `docker compose logs --tail=100 web worker`, `docker compose exec -T redis redis-cli ping`, and `/api/v1/health` (Redis should be `up`). | Ensure `redis` is healthy on the `app` network and Redis 7 is running, then restart `web` and `worker`. |
| Submission stays `PENDING` or `RUNNING` | Check `verify-phase4.mjs status <id>`, worker logs, and Judge0 logs/reachability. | Start a stopped worker for `PENDING` jobs. `RUNNING` rows are retried on transient Judge0 failures; after the stuck timeout the sweep marks them `SYSTEM_ERROR`. See section 9.5 for the stale-row and outage procedures. |
| Submission ends as `SYSTEM_ERROR` | Look for `worker.judge_submission.retry` and `worker.judge_submission.system_error` entries and a Judge0 outage. | Restore Judge0, wait for authenticated `/version` to return `200`, then submit a new run. Stale rows are not automatically requeued. |
| Hidden test content appears in an API response, DB snapshot, or log | Treat this as a release-blocking failure. Stop exposing the stack, inspect the workspace/assignment query and DTO path, and check `SubmissionResult`/logs. | Do not proceed with deployment. Fix and re-run the hidden-test checks in sections 8.2 and 9.1 plus the integration tests. |
| `enable_network: true` is not rejected with `422` | Confirm `ALLOW_ENABLE_NETWORK=false` is present on both `judge0-server` and `judge0-worker`, and check `config_info.allow_enable_network` in section 7.1. | Recreate the Judge0 services from the current `docker-compose.yml`; do not rely only on application-side `enable_network: false`. |
| Memory-limit check returns `RUNTIME_ERROR` | Review the Judge0 CE 1.13.1 note in section 9.3. | `RUNTIME_ERROR` is the expected cgroup OOM mapping; require that the verdict is not `ACCEPTED`. |
| Host port `3000` is already in use | Check the listener on the host or set `APP_PORT` in `.env`. | Choose a free `APP_PORT`, set `NEXTAUTH_URL` and `BASE_URL` to the same host/port, then recreate `web`. |
| Compose output unexpectedly reveals secrets | `docker compose config` prints interpolated values. | Use `docker compose config -q` for validation and avoid sharing raw Compose config or logs. |

---

## 11. Verification record

**Record status: PARTIAL — 2026-12-22.** This record combines the application-tier
checks from 2026-12-21 with a Judge0 CE 1.13.1 API and Isolate smoke check on
2026-12-22. Seed data is loaded. Judge0 server and worker were started only for
verification and stopped after evidence capture; containers, volumes, and data
were preserved. Live execution is **BLOCKED** by WSL2 Isolate behavior, not by a
source-code defect. A row is **PASS** only where the command was executed and
matched the expected result. Static review is recorded separately and is not
runtime verification. **FAIL** rows record observed mismatches or environment
failures; the `/workers` statistics and WSL2 Isolate failures are listed below.

### 11.1 Environment

| Item | Recorded value |
| --- | --- |
| Date/time (UTC) | 2026-12-21 and 2026-12-22; latest health response timestamp `2026-12-22T02:47:11.293Z` |
| Host | Windows 11, WSL2 Ubuntu; Docker Desktop 4.103.0 |
| Docker Engine / Compose | Engine `29.10.2`; Compose `v5.8.1` |
| Kernel | `6.18.58.1-microsoft-standard-WSL2` |
| Resources | 16 CPUs; `8,231,198,720` bytes RAM reported by Docker |
| Application URL | `http://localhost:3000` (`APP_PORT=3000`) |
| Commit | `2369f52` (`Phase 4 - Docker Deployment and Verification Runbook`); no Phase 1-4 source changes in this verification; this verification record is updated in the working tree |
| Images | `web` `54e376e7e898`; `worker` `1f0ce5be4bf2`; `migrate` `bc723d2063e4`; `postgres:17-alpine`; `redis:7-alpine`; `judge0/judge0:1.13.1` (`6b5d6a66aa19`) |
| Tester | Automated runbook verification (OpenCode session) |

### 11.2 Checklist

| # | Check | Section | Result (Pass/Fail/Not Run/Blocked) | Observed evidence / notes |
| --- | --- | --- | --- | --- |
| 1 | `docker compose config -q` exits `0`; expected 9 services listed | 3 | PASS | Exit `0`; services: `postgres`, `redis`, `migrate`, `judge0-db`, `judge0-redis`, `judge0-server`, `judge0-worker`, `worker`, `web`. |
| 2 | Application images built successfully | 4 | PASS | `web`, `worker`, and `migrate` images are present and are the images used by the running containers; image creation timestamps were `06:16Z`. No rebuild was performed during this verification. |
| 3 | `web` and `worker` run as non-root; no `.env` in built images | 4, 6 | PASS | `web` is `uid=1001(nextjs)`; `worker` is `uid=1001(worker)`; one-off checks printed `migrate:no-env`, `web:no-env`, and `worker:no-env`. |
| 4 | `postgres`, `redis`, `judge0-db`, `judge0-redis` become healthy | 5 | PASS | `docker compose ps` showed all four as `Up ... (healthy)`. |
| 5 | `migrate` exits `0`; 4 migrations found; schema up to date | 5 | PASS | `migrate` exited `0`; logs applied all four migrations; `_prisma_migrations` contains four finished rows: `init_phase1`, `phase2_lab_management`, `phase3_assignments_and_problems`, `phase4_submissions_and_progress`. |
| 6 | Optional seed creates demo accounts, problem, visible/hidden tests, and assignment | 5 | PASS | Database contains `3` users, `2` problems, `6` problem templates, `4` test cases (`2` hidden), and `1` assignment; `0` `SubmissionResult` and `0` `StudentProgress` rows. The seed was not re-run during this verification pass. |
| 7 | `web` healthy; `/api/v1/health` returns `200` with DB and Redis `up` | 6 | PASS | HTTP `200`; body showed `status: "ok"`, `database: "up"`, and `redis: "up"`; Compose reported `web` healthy. |
| 8 | Unauthenticated dashboard API returns `401`; `/login` returns `200` | 6 | PASS | `/api/v1/student/dashboard` returned `401 UNAUTHORIZED`; `/login` returned `200`. |
| 9 | Judge0 unauthenticated `/version` returns `401`; authenticated returns `1.13.1` | 7.1 | PASS | Unauthenticated `GET /version` returned `401`; authenticated `GET /version` returned `200` with body `1.13.1`. |
| 10 | Judge0 `config_info` matches network, callbacks, CPU/wall/memory/queue limits | 7.1 | PASS | `enable_network=false`, `allow_enable_network=false`, `enable_callbacks=false`, `max_cpu_time_limit=30`, `max_wall_time_limit=60`, `max_memory_limit=1048576`, `max_queue_size=100`. |
| 11 | Judge0 `/workers` shows at least one available worker | 7.1 | FAIL | `/workers` returned `[{"queue":"1.13.1","size":0,"available":0,"idle":0,"working":0,"paused":0,"failed":0}]`. Two Resque worker processes were running and processed a direct submission, so this is an API statistics/readiness mismatch to re-check on native Linux. |
| 12 | Only `web` publishes a host port; `judge0` network is internal | 7.2 | PASS | `docker compose port web 3000` returned `0.0.0.0:3000`; `docker compose port judge0-server 2358` had no usable published mapping (`:0`), and `curl http://127.0.0.1:2358/version` failed with exit `7`. `judge0` network `Internal=true`; `app` network `Internal=false`. |
| 13 | `worker` reaches Judge0 hosts; `web` cannot resolve/reach Judge0 services | 7.3 | PASS | `getent hosts` from `worker` resolved `judge0-server`, `judge0-db`, `judge0-redis`, `postgres`, and `redis`; `web` fetches to all three Judge0 targets failed with `ENOTFOUND`; `judge0-server` resolved neither `postgres` nor `redis`. |
| 14 | Judge0 rejects `enable_network: true` with `422` | 7.4 | PASS | Direct Judge0 `POST /submissions?base64_encoded=false` with `enable_network: true` returned HTTP `422` `{"enable_network":["enabling network is not allowed"]}`. |
| 15a | Application Redis and Judge0 Redis authentication behavior | 7.5 | PASS | Application `redis-cli ping` returned `PONG`; `judge0-redis` without a password returned `NOAUTH Authentication required.`; with its container environment password it returned `PONG`. |
| 15b | Judge0 privilege boundary; app containers not privileged; no Docker socket mounted | 7.5 | PASS | `judge0-server` and `judge0-worker` report `Privileged=true`; `web` and `worker` report `Privileged=false`; all four have `Mounts=[]`; Compose has no `docker.sock` reference. |
| 15c | Direct Judge0 Python execution smoke | 7.1, 8 | FAIL | `POST /submissions` returned a token, then polling reached status `13 Internal Error` with message `No such file or directory @ rb_sysopen - /box/script.py`. `judge0-worker` logged `Failed to create control group /sys/fs/cgroup/memory/box-1/: No such file or directory` and `chown: cannot access '/box'`. This is the WSL2 Isolate limitation. |
| 16 | Python Run reaches `ACCEPTED`, stdout `15\n`, 1/1 visible test | 8.2 | BLOCKED | Live Judge0 execution fails on WSL2 Isolate (see 15c); no five-language matrix or app-level Run was executed. |
| 17 | C Run reaches `ACCEPTED`, stdout `15\n`, 1/1 visible test | 8.2 | BLOCKED | Live Judge0 execution fails on WSL2 Isolate (see 15c); no five-language matrix or app-level Run was executed. |
| 18 | C++ Run reaches `ACCEPTED`, stdout `15\n`, 1/1 visible test | 8.2 | BLOCKED | Live Judge0 execution fails on WSL2 Isolate (see 15c); no five-language matrix or app-level Run was executed. |
| 19 | Java Run reaches `ACCEPTED`, stdout `15\n`, 1/1 visible test | 8.2 | BLOCKED | Live Judge0 execution fails on WSL2 Isolate (see 15c); no five-language matrix or app-level Run was executed. |
| 20 | JavaScript Run reaches `ACCEPTED`, stdout `15\n`, 1/1 visible test | 8.2 | BLOCKED | Live Judge0 execution fails on WSL2 Isolate (see 15c); no five-language matrix or app-level Run was executed. |
| 21 | Graded Python Submit reaches `ACCEPTED` 2/2; hidden result and top-level output redacted | 8.2 | BLOCKED | Requires live Judge0 execution; not run because Isolate fails on WSL2. |
| 22 | Workspace response exposes only visible test and `hiddenTestCount: 1`; progress `SOLVED` | 8.2 | BLOCKED | Authenticated validation helper loaded the assignment: visible test `12345 -> 15`, `hiddenTestCount: 1`, and no hidden seed content in the assignment detail passed. Progress `SOLVED` was not verified because execution is blocked. |
| 23 | Server-side DB has both seed tests; hidden `SubmissionResult` rows store no stdout/stderr | 9.1 | BLOCKED | Database has `4` test cases including `2` hidden, and `0` `SubmissionResult` rows. Static query/DTO redaction and worker write-time redaction were reviewed; runtime hidden-result check requires a successful graded submission. |
| 24 | `web`/`worker` logs contain no hidden test inputs/outputs or submission source snippets | 9.1 | PASS | Log search for `9080` and `verification-runtime-error` returned `0` matches. This is a log-hygiene check only; no successful live submission was executed. |
| 25 | Network membership checks confirm only `worker` is dual-homed | 9.2 | PASS | Runtime network inspection: `web` is on `college-code-hub_app` only; `worker` is on `app` and `judge0`; `judge0-server`, `judge0-worker`, `judge0-db`, and `judge0-redis` are on `judge0` only. |
| 26 | Limit checks: compile error, runtime error, TLE, network blocked, memory failure, output truncation | 9.3 | BLOCKED | Requires live Judge0 execution; not run because Isolate fails on WSL2. |
| 27 | CSRF/content-type/source/custom-input validation checks match table | 9.4 | PASS | Authenticated helper `validation` mode exited `0`: missing Origin `403 CSRF_ORIGIN_MISSING`; cross-site Origin `403 CSRF_ORIGIN_MISMATCH`; non-JSON `415 UNSUPPORTED_MEDIA_TYPE`; oversized source `422 VALIDATION_ERROR`; oversized custom input `422 VALIDATION_ERROR`. No jobs were enqueued. |
| 28 | Rate limit returns `429 RATE_LIMITED` with numeric `Retry-After` on Run 11 | 9.4 | NOT RUN | Requires an authenticated seeded student and live API requests; not executed while live execution is blocked to avoid creating additional failing submissions. |
| 29 | Worker recovery A: queued job persists while worker stopped and completes after start | 9.5 | BLOCKED | Requires an authenticated submission and live Judge0 completion. |
| 30 | Worker recovery B: Judge0 outage retries, ends `SYSTEM_ERROR`, new run recovers | 9.5 | BLOCKED | Three earlier `PYTHON` Run-only rows ended `SYSTEM_ERROR` with stderr `Judge0 request failed.` after retries while Judge0 was unavailable; successful recovery after Judge0 start could not be verified because Isolate fails on WSL2. |
| 31 | Worker recovery C: stale `RUNNING` row reaped as `SYSTEM_ERROR`; defaults restored | 9.5 | NOT RUN | Not exercised against the Compose database. |
| 32 | Optional host smoke test completed and recorded, or explicitly marked not applicable | 8.3 | NOT RUN | `npm run smoke` was not run: the Compose database and Redis are not published to the host and live Judge0 is blocked. |
| 33 | Cleanup performed as intended; evidence stored without secrets | 10.1 | NOT RUN | Cleanup was intentionally not performed; containers, volumes, and data were preserved. Judge0 server/worker were stopped after evidence capture; no destructive command was run. |
| 34 | Unit tests pass | 11.3 | PASS | `npm run test:unit`: 17 files / 159 tests passed in 4.26 seconds on 2026-12-22. |
| 35 | ESLint passes | 11.3 | PASS | `npm run lint`: exit `0`, no warnings. |
| 36 | TypeScript typecheck passes | 11.3 | PASS | `npm run typecheck`: exit `0`. |
| 37 | Integration tests pass against a test database | 11.3 | NOT RUN | The host test database and Redis were not provisioned for this run; the Compose database and Redis are internal-only. No integration test was run against Compose. |
| 38 | Production build completed in this verification pass | 11.3 | NOT RUN | The application images were built earlier and are running, but no rebuild was performed during this pass to avoid disturbing healthy services. |

### 11.3 Automated tests and static review

| Check | Result | Evidence |
| --- | --- | --- |
| `npm run test:unit` | PASS | 17 test files and 159 tests passed in 4.26 seconds on 2026-12-22. |
| `npm run lint` | PASS | Exit `0`; zero warnings. |
| `npm run typecheck` | PASS | Exit `0`. |
| Live authenticated API validation helper (`validation` mode) | PASS | Exit `0`; CSRF, content-type, source-size, and custom-input-size checks matched expected statuses/codes; `loadTarget()` confirmed the workspace response shape and hidden-test filtering. |
| `npm run test:integration` | NOT RUN | Host test PostgreSQL/Redis were not provisioned; not run against the Compose services. |
| Production build in this pass | NOT RUN | Existing `web`, `worker`, and `migrate` images are running; no rebuild was performed. |
| Judge0 API, configuration, network, and privilege checks | PASS | Version `401`/`200 1.13.1`, `config_info` bounds, five language IDs, `422` for `enable_network: true`, internal network isolation, dual-homed worker only, and privilege flags all matched; `/workers` statistics failed as recorded above. |
| Hidden-test redaction | STATIC REVIEWED — live runtime BLOCKED | Workspace queries filter `isHidden: false` and expose only a hidden count; student DTOs expose only order, verdict, time, and memory for hidden results; worker results discard hidden stdout/stderr at write time. Live hidden-result redaction requires a successful submission, blocked by WSL2 Isolate. |
| Worker retry and stale recovery | STATIC REVIEWED — live runtime BLOCKED | Three attempts with exponential backoff; transient failures reset `RUNNING` to `PENDING` and clear partial results; exhaustion marks `SYSTEM_ERROR`; stale `RUNNING` rows are swept to `SYSTEM_ERROR`; graceful `SIGTERM` closes the worker. |
| Rate, size, and request validation | PASS (validation live) — rate/queue live NOT RUN | Live CSRF/content-type/source/custom-input checks passed; per-user rate limits, `Retry-After`, and queue behavior are implemented and covered by unit/integration test files, but live rate/queue checks were not run. |
| Redis and network configuration | PASS | Application Redis is unauthenticated on the internal `app` network by design; Judge0 Redis requires a password. Only `web` publishes a host port; `judge0` is internal; only `worker` is dual-homed. |

### 11.4 Findings and remaining native Linux work

- **Seed data is present.** The database contains `3` users (`admin`, `teacher`,
  `student`), `2` problems, `6` problem templates, `4` test cases (`2` hidden),
  and `1` assignment. It has `3` failed `PYTHON` Run-only submissions with
  `SYSTEM_ERROR` / `Judge0 request failed.` from when Judge0 was unavailable,
  and `0` `SubmissionResult` and `0` `StudentProgress` rows. The seed was not
  re-run during this verification; do not clean or delete this data without an
  explicit decision.
- **Judge0 API and security controls passed.** The pinned
  `judge0/judge0:1.13.1` image was present (`6b5d6a66aa19`) and
  `judge0-server`/`judge0-worker` were started for verification. Unauthenticated
  `/version` returned `401`; authenticated `/version` returned `200 1.13.1`;
  `/config_info` matched the configured network, callback, CPU, wall, memory,
  and queue bounds; the five configured language IDs (`71`, `50`, `54`, `62`,
  `63`) were present and unarchived; `enable_network: true` returned `422`;
  network isolation, dual-homed worker, privilege boundary, and no-Docker-socket
  mounts passed. Judge0 server/worker were stopped after evidence capture.
- **Live Isolate execution is blocked on WSL2.** A direct Judge0 Python
  submission created a token, then reached status `13 Internal Error` with
  message `No such file or directory @ rb_sysopen - /box/script.py`.
  `judge0-worker` logged `Failed to create control group
  /sys/fs/cgroup/memory/box-1/: No such file or directory` and
  `chown: cannot access '/box'`. This is the expected WSL2 Docker Desktop
  Isolate incompatibility, not a Python source or language-ID defect. It blocks
  the five-language matrix, graded Submit, progress, hidden-result runtime
  checks, execution limits, and recovery tests.
- **Judge0 `/workers` statistics need native-Linux re-check.** The API returned
  queue `1.13.1` with `available: 0, idle: 0, working: 0` while two Resque
  worker processes were running and processed the direct submission.
- **Remaining native Linux verification steps:**
  1. Use a native Linux Docker Engine host (bare metal or Linux VM) with
     privileged-container, namespace, and cgroup support. Do not use Docker
     Desktop/WSL2 for production Isolate validation.
  2. Start `judge0-server` and `judge0-worker` with the existing
     `judge0/judge0:1.13.1` image and confirm authenticated `/version`,
     `/config_info`, `/workers` (`available > 0`), network isolation, privilege,
     and `enable_network` rejection in section 7.
  3. Run the five-language Run matrix, graded Python Submit, workspace/progress
     checks, hidden-result redaction, execution-limit, rate-limit, and
     worker-recovery checks in sections 8 and 9. Use the existing seed data or
     re-run the documented seed only after reviewing its credentials.
  4. Record every result in section 11.2. Do not mark Judge0 execution checks
     PASS without real execution evidence.
  5. Optionally run the integration suite, smoke test, and production rebuild
     against the native Linux host as part of final Phase 4 sign-off.
  6. If Judge0's Rails database setup fails on PostgreSQL 17, investigate the
     upstream Judge0 CE 1.13.1 PostgreSQL 16.2/Redis 7.2.4 compatibility
     difference; the fallback is to pin `judge0-db` to a supported PostgreSQL
     version after testing.
- No Phase 1-4 source-code defect was identified by this verification, and no
  source file, schema, migration, API, auth policy, or `.env` file was changed.

### 11.5 Sign-off

| Field | Value |
| --- | --- |
| Overall result | PARTIAL — application tier PASS; Judge0 API/security PASS; live Isolate execution BLOCKED on WSL2; `/workers` statistics FAIL |
| Verified by | Automated runbook verification (OpenCode session) |
| Date/time (UTC) | 2026-12-22 |
| Remaining failures or caveats | WSL2 Isolate cannot create cgroups/`/box`; five-language matrix, graded Submit/progress, hidden-result runtime, limits, rate/queue, worker recovery, integration tests, smoke, and rebuild not run; `/workers` available=0; Phase 5 not started |
| Follow-up ticket(s) | Native Linux Docker host end-to-end Judge0 verification |

This record does not approve Phase 5 or claim Judge0 Isolate security. Phase 4
remains partially verified: the application tier, Judge0 API/security
configuration, and authenticated validation checks passed, but real code
execution is BLOCKED until the BLOCKED and NOT RUN rows are executed and
recorded on a native Linux host. Phase 5 has not been started.

## Appendix A: API verification helper

Save the following code as `/tmp/verify-phase4.mjs` on the Docker host (Node
20+; no npm dependencies). It reads `BASE_URL`, `STUDENT_EMAIL`,
`STUDENT_PASSWORD`, and an optional mode argument:

- `matrix` (default): five-language Run matrix plus graded Python Submit and
  workspace checks.
- `limits`: compilation error, runtime error, time limit, network isolation,
  memory limit, and output truncation checks.
- `validation`: CSRF, content-type, source-size, and custom-input-size checks.
- `rate`: eleven Run requests to verify `429 RATE_LIMITED` and `Retry-After`.
- `submit-one`: creates one Python Run submission and prints its UUID.
- `status <id>`: prints the submission's current status.
- `poll <id> [expected-status]`: polls until terminal and compares the expected
  status (default `ACCEPTED`).

The helper never prints the password and uses only Node's built-in `fetch`.

```javascript
// Phase 4 Docker-internal verification helper (Node 20+; no dependencies).
const baseUrl = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const origin = new URL(baseUrl).origin;
const email = (process.env.STUDENT_EMAIL ?? "student@collegecodehub.local").trim();
const password = process.env.STUDENT_PASSWORD;
const mode = process.argv[2] ?? "matrix";

if (!password) {
  console.error("Set STUDENT_PASSWORD (SEED_DEMO_PASSWORD from .env).");
  process.exit(1);
}

const cookies = new Map();

function captureCookies(response) {
  const raw =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : response.headers.get("set-cookie")
        ? [response.headers.get("set-cookie")]
        : [];
  for (const header of raw) {
    const pair = header.split(";", 1)[0] ?? "";
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (!value || /max-age=0/i.test(header)) cookies.delete(name);
    else cookies.set(name, value);
  }
}

async function request(path, init = {}) {
  const headers = new Headers(init.headers);
  if (cookies.size > 0) {
    headers.set(
      "cookie",
      [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    );
  }
  const response = await fetch(new URL(path, baseUrl), {
    redirect: "manual",
    ...init,
    headers,
  });
  captureCookies(response);
  return response;
}

async function readJson(response, label) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      `${label}: expected JSON but received HTTP ${response.status}: ${text.slice(0, 300)}`,
    );
  }
}

async function api(path, init = {}) {
  const response = await request(path, init);
  const body = await readJson(response, path);
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function login() {
  const csrfBody = await readJson(await request("/api/auth/csrf"), "csrf");
  const form = new URLSearchParams({
    csrfToken: csrfBody.csrfToken,
    email,
    password,
    callbackUrl: `${baseUrl}/`,
    json: "true",
  });
  const response = await request("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const body = await readJson(response, "login");
  if (response.status >= 400 || String(body.url ?? "").includes("error=")) {
    throw new Error(`Login failed: HTTP ${response.status} ${JSON.stringify(body)}`);
  }
  const session = await api("/api/auth/session");
  const sessionEmail = session?.user?.email?.toLowerCase();
  if (sessionEmail !== email.toLowerCase()) {
    throw new Error(
      `Expected student session for ${email}, got ${sessionEmail ?? "none"}`,
    );
  }
}

function assertNoHiddenSeedContent(serialized, label) {
  const hiddenValues = [JSON.stringify("9080\n"), JSON.stringify("17\n")];
  if (hiddenValues.some((value) => serialized.includes(value))) {
    throw new Error(`Hidden test content leaked in the ${label} response.`);
  }
}

async function loadTarget() {
  const assignments = await api("/api/v1/student/assignments");
  const list = Array.isArray(assignments.data) ? assignments.data : [];
  const assignment =
    list.find((item) => item.title === "Loops and Number Basics") ?? list[0];
  if (!assignment) throw new Error("No visible assignment found; run the seed first.");
  const detail = await api(`/api/v1/student/assignments/${assignment.id}`);
  const question =
    detail.data.questions.find((item) => item.problem.slug === "sum-of-digits") ??
    detail.data.questions[0];
  if (!question) throw new Error("The assignment has no questions.");
  const problem = question.problem;
  const visible = problem.testCases ?? [];
  if (!visible.some((tc) => tc.input === "12345\n" && tc.expectedOutput === "15\n")) {
    throw new Error("Visible seed test 12345 -> 15 is missing from the assignment detail.");
  }
  if (problem.hiddenTestCount !== 1 || visible.length !== 1) {
    throw new Error(
      `Expected 1 visible and 1 hidden test, got ${visible.length} / ${problem.hiddenTestCount}.`,
    );
  }
  assertNoHiddenSeedContent(JSON.stringify(detail), "assignment detail");
  return { assignmentId: assignment.id, problemId: problem.id, problem };
}

const solutions = {
  PYTHON: "n = int(input())\nprint(sum(int(d) for d in str(n)))\n",
  C: '#include <stdio.h>\nint main(void) {\n  int n, s = 0;\n  if (scanf("%d", &n) != 1) return 0;\n  while (n > 0) { s += n % 10; n /= 10; }\n  printf("%d\\n", s);\n  return 0;\n}\n',
  CPP: '#include <iostream>\nint main() {\n  int n, s = 0;\n  if (!(std::cin >> n)) return 0;\n  while (n > 0) { s += n % 10; n /= 10; }\n  std::cout << s << "\\n";\n  return 0;\n}\n',
  JAVA: "import java.util.Scanner;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    int n = sc.nextInt();\n    int s = 0;\n    while (n > 0) { s += n % 10; n /= 10; }\n    System.out.println(s);\n  }\n}\n",
  JAVASCRIPT:
    'const n = parseInt(require("fs").readFileSync(0, "utf8").trim(), 10);\nlet s = 0;\nlet x = n;\nwhile (x > 0) { s += x % 10; x = Math.floor(x / 10); }\nconsole.log(s);\n',
};

async function createSubmission(kind, payload) {
  const path =
    kind === "run" ? "/api/v1/student/run" : "/api/v1/student/submissions";
  const body = await api(path, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return body.data.id;
}

async function waitForSubmission(id, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = null;
  while (Date.now() < deadline) {
    const body = await api(`/api/v1/student/submissions/${id}`);
    const detail = body.data;
    if (detail.status !== lastStatus) {
      lastStatus = detail.status;
      console.error(`  submission ${id}: ${detail.status}`);
    }
    if (detail.status !== "PENDING" && detail.status !== "RUNNING") return detail;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for submission ${id}.`);
}

async function execute(kind, payload, options = {}) {
  const id = await createSubmission(kind, payload);
  const detail = await waitForSubmission(id);
  const summary = `${payload.language} ${kind}: status=${detail.status} passed=${detail.passedTests}/${detail.totalTests} timeMs=${detail.executionTimeMs} memoryKb=${detail.memoryKb}`;
  console.log(summary);
  if (options.expectedStatuses && !options.expectedStatuses.includes(detail.status)) {
    console.log(JSON.stringify(detail, null, 2));
    throw new Error(`${summary}; expected ${options.expectedStatuses.join(" or ")}`);
  }
  if (options.check) options.check(detail);
  return detail;
}

async function runMatrix(target) {
  console.log("== Five-language Run matrix (visible sample 12345 -> 15) ==");
  for (const [language, sourceCode] of Object.entries(solutions)) {
    await execute(
      "run",
      {
        problemId: target.problemId,
        assignmentId: target.assignmentId,
        language,
        sourceCode,
      },
      {
        expectedStatuses: ["ACCEPTED"],
        check: (detail) => {
          if (detail.stdout !== "15\n") {
            throw new Error(
              `${language}: expected stdout "15\\n", got ${JSON.stringify(detail.stdout)}`,
            );
          }
          if (detail.isRunOnly !== true) {
            throw new Error(`${language}: expected isRunOnly=true`);
          }
          if (detail.passedTests !== 1 || detail.totalTests !== 1) {
            throw new Error(
              `${language}: expected 1/1 visible test, got ${detail.passedTests}/${detail.totalTests}`,
            );
          }
        },
      },
    );
  }

  console.log("== Graded Submit (visible + hidden tests) ==");
  await execute(
    "submit",
    {
      problemId: target.problemId,
      assignmentId: target.assignmentId,
      language: "PYTHON",
      sourceCode: solutions.PYTHON,
    },
    {
      expectedStatuses: ["ACCEPTED"],
      check: (detail) => {
        if (detail.isRunOnly !== false) {
          throw new Error("Graded submission marked run-only.");
        }
        if (detail.passedTests !== 2 || detail.totalTests !== 2) {
          throw new Error(
            `Expected 2/2 tests, got ${detail.passedTests}/${detail.totalTests}`,
          );
        }
        if (detail.results.length !== 2) {
          throw new Error(`Expected 2 results, got ${detail.results.length}`);
        }
        const hidden = detail.results.find((result) => result.order === 2);
        if (!hidden || hidden.verdict !== "ACCEPTED") {
          throw new Error("Hidden test result missing or not accepted.");
        }
        if ("stdout" in hidden || "stderr" in hidden || "testCaseId" in hidden) {
          throw new Error("Hidden result exposes stdout, stderr, or testCaseId.");
        }
        if (detail.stdout !== null || detail.stderr !== null) {
          throw new Error("Graded submission exposes top-level stdout/stderr.");
        }
        if (detail.customInput !== null) {
          throw new Error("Graded submission exposes customInput.");
        }
      },
    },
  );

  const workspace = await api(
    `/api/v1/student/problems/sum-of-digits?assignmentId=${target.assignmentId}`,
  );
  const problem = workspace.data.problem;
  if (problem.hiddenTestCount !== 1 || problem.testCases.length !== 1) {
    throw new Error("Workspace hidden test count/filter mismatch.");
  }
  if (
    !problem.testCases.some(
      (tc) => tc.input === "12345\n" && tc.expectedOutput === "15\n",
    )
  ) {
    throw new Error("Workspace is missing the visible seed test 12345 -> 15.");
  }
  assertNoHiddenSeedContent(JSON.stringify(workspace), "workspace");
  if (workspace.data.progress?.status !== "SOLVED") {
    throw new Error(
      `Expected progress SOLVED after accepted submit, got ${workspace.data.progress?.status}`,
    );
  }
  console.log(
    "Workspace progress:",
    workspace.data.progress?.status,
    "| hidden tests redacted:",
    problem.hiddenTestCount,
  );
}

async function runLimits(target) {
  const base = { problemId: target.problemId, assignmentId: target.assignmentId };

  console.log("== Compilation error (C) ==");
  await execute(
    "run",
    {
      ...base,
      language: "C",
      sourceCode: '#include <stdio.h>\nint main(void) { printf("x") return 0; }\n',
    },
    {
      expectedStatuses: ["COMPILATION_ERROR"],
      check: (detail) => {
        if (!detail.compileOutput) {
          throw new Error("Compilation error has no compileOutput.");
        }
      },
    },
  );

  console.log("== Runtime error (Python) ==");
  await execute(
    "run",
    {
      ...base,
      language: "PYTHON",
      sourceCode: "raise RuntimeError('verification-runtime-error')\n",
    },
    { expectedStatuses: ["RUNTIME_ERROR"] },
  );

  console.log("== Time limit (Python infinite loop) ==");
  const started = Date.now();
  await execute(
    "run",
    { ...base, language: "PYTHON", sourceCode: "while True:\n    pass\n" },
    { expectedStatuses: ["TIME_LIMIT_EXCEEDED"] },
  );
  const elapsed = Date.now() - started;
  if (elapsed > 30000) {
    throw new Error(
      `Time-limit verdict took ${elapsed} ms; expected termination near the 2s wall limit.`,
    );
  }

  console.log("== Network blocked (Python custom input run) ==");
  const networkSource = [
    "import socket",
    "s = socket.socket()",
    "s.settimeout(0.5)",
    "try:",
    "    s.connect(('1.1.1.1', 53))",
    "    print('network-enabled')",
    "except OSError as exc:",
    "    print('network-blocked:', exc.errno)",
    "",
  ].join("\n");
  await execute(
    "run",
    {
      ...base,
      language: "PYTHON",
      sourceCode: networkSource,
      customInput: "not-used\n",
    },
    {
      expectedStatuses: ["ACCEPTED"],
      check: (detail) => {
        const out = detail.stdout ?? "";
        if (!out.startsWith("network-blocked:") || out.includes("network-enabled")) {
          throw new Error(
            `Judge0 network isolation check failed; stdout=${JSON.stringify(detail.stdout)}`,
          );
        }
      },
    },
  );

  console.log("== Memory limit (Python 200 MB allocation) ==");
  await execute(
    "run",
    {
      ...base,
      language: "PYTHON",
      sourceCode: "x = bytearray(200 * 1024 * 1024)\nprint(len(x))\n",
      customInput: "not-used\n",
    },
    { expectedStatuses: ["RUNTIME_ERROR", "MEMORY_LIMIT_EXCEEDED"] },
  );
  console.log(
    "  (Judge0 CE 1.13.1 may report cgroup OOM as RUNTIME_ERROR; that is expected.)",
  );

  console.log("== Output truncation (15000 chars) ==");
  await execute(
    "run",
    {
      ...base,
      language: "PYTHON",
      sourceCode: "print('A' * 15000)\n",
      customInput: "not-used\n",
    },
    {
      expectedStatuses: ["ACCEPTED"],
      check: (detail) => {
        const out = detail.stdout ?? "";
        if (
          !out.startsWith("A".repeat(100)) ||
          !out.endsWith("\n...[output truncated]") ||
          out.length > 11000
        ) {
          throw new Error(`Expected truncated stdout, got length ${out.length}.`);
        }
      },
    },
  );
}

async function runValidation(target) {
  const validPayload = {
    problemId: target.problemId,
    assignmentId: target.assignmentId,
    language: "PYTHON",
    sourceCode: "print(15)\n",
  };
  const expectError = async (label, init, expectedStatus, expectedCode) => {
    const response = await request("/api/v1/student/run", init);
    const body = await readJson(response, label);
    console.log(
      `${label}: HTTP ${response.status} code=${body?.error?.code ?? "n/a"}`,
    );
    if (response.status !== expectedStatus || body?.error?.code !== expectedCode) {
      throw new Error(
        `${label}: expected HTTP ${expectedStatus} ${expectedCode}, got ${response.status} ${JSON.stringify(body)}`,
      );
    }
  };

  await expectError(
    "missing Origin",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validPayload),
    },
    403,
    "CSRF_ORIGIN_MISSING",
  );
  await expectError(
    "cross-site Origin",
    {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify(validPayload),
    },
    403,
    "CSRF_ORIGIN_MISMATCH",
  );
  await expectError(
    "non-JSON content type",
    {
      method: "POST",
      headers: { origin, "content-type": "text/plain" },
      body: JSON.stringify(validPayload),
    },
    415,
    "UNSUPPORTED_MEDIA_TYPE",
  );
  await expectError(
    "oversized source",
    {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ ...validPayload, sourceCode: "x".repeat(70000) }),
    },
    422,
    "VALIDATION_ERROR",
  );
  await expectError(
    "oversized custom input",
    {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ ...validPayload, customInput: "x".repeat(10001) }),
    },
    422,
    "VALIDATION_ERROR",
  );
  console.log("Validation checks passed (no Judge0 jobs were enqueued).");
}

async function runRate(target) {
  const payload = {
    problemId: target.problemId,
    assignmentId: target.assignmentId,
    language: "PYTHON",
    sourceCode: "print(15)\n",
    customInput: "12345\n",
  };
  for (let index = 1; index <= 11; index += 1) {
    const response = await request("/api/v1/student/run", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await readJson(response, `rate run ${index}`);
    if (index <= 10) {
      if (response.status !== 201) {
        throw new Error(
          `Run ${index}: expected 201, got ${response.status} ${JSON.stringify(body)}`,
        );
      }
      console.log(`Run ${index}: HTTP 201`);
    } else {
      const retryAfter = response.headers.get("retry-after");
      console.log(`Run 11: HTTP ${response.status} Retry-After=${retryAfter ?? "missing"}`);
      if (
        response.status !== 429 ||
        body?.error?.code !== "RATE_LIMITED" ||
        !retryAfter
      ) {
        throw new Error(
          `Rate limit check failed: HTTP ${response.status} ${JSON.stringify(body)}`,
        );
      }
    }
  }
  console.log(
    "Rate limit check passed (wait for Retry-After seconds before further Run calls).",
  );
}

async function submitOne(target) {
  const id = await createSubmission("run", {
    problemId: target.problemId,
    assignmentId: target.assignmentId,
    language: "PYTHON",
    sourceCode: solutions.PYTHON,
  });
  process.stdout.write(`${id}\n`);
}

async function main() {
  await login();
  if (mode === "status") {
    const id = process.argv[3];
    if (!id) throw new Error("Usage: node verify-phase4.mjs status <submission-id>");
    const body = await api(`/api/v1/student/submissions/${id}`);
    console.log(body.data.status);
    return;
  }
  if (mode === "poll") {
    const id = process.argv[3];
    if (!id) throw new Error("Usage: node verify-phase4.mjs poll <submission-id> [status]");
    const expected = process.argv[4] ?? "ACCEPTED";
    const detail = await waitForSubmission(id);
    console.log(
      `${detail.id}: status=${detail.status} passed=${detail.passedTests}/${detail.totalTests} stdout=${JSON.stringify(detail.stdout)}`,
    );
    if (detail.status !== expected) {
      console.log(JSON.stringify(detail, null, 2));
      throw new Error(`Expected ${expected}, got ${detail.status}`);
    }
    return;
  }
  const target = await loadTarget();
  if (mode === "submit-one") {
    await submitOne(target);
    return;
  }
  console.log(
    `Problem ${target.problem.slug} (${target.problemId}), assignment ${target.assignmentId}`,
  );
  if (mode === "matrix") await runMatrix(target);
  else if (mode === "limits") await runLimits(target);
  else if (mode === "validation") await runValidation(target);
  else if (mode === "rate") await runRate(target);
  else throw new Error(`Unknown mode: ${mode}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
```
