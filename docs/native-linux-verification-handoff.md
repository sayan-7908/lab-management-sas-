# Native Linux Docker Verification Handoff Checklist

> **Phase 7 status: INCOMPLETE — not production-ready.**
> This checklist is the handoff for executing the blocked native Linux Docker
> Engine acceptance gates. It is **not** evidence that those gates passed.
> As of 2026-12-26, the only available Docker daemon was Windows 11 + Docker
> Desktop/WSL2, which is not an acceptable substitute. Earlier Docker
> Desktop/WSL2 evidence is partial only: Judge0 `/workers` returned
> `available: 0` while Resque workers consumed jobs (**FAIL**), and real
> Judge0 CE Isolate execution failed all five languages (**BLOCKED**).
> Environment-independent local regression passed on the Windows host, but it
> is not native Linux deployment evidence.

## 0. Rules, statuses, and current baseline

### 0.1 Status definitions

Use only these four statuses in the verification record:

| Status | Meaning |
| --- | --- |
| **PASS** | The command was executed on the genuine native Linux Docker Engine host and the observed result matched the expected result. Evidence is attached. |
| **FAIL** | The command was executed on the native Linux host and did not match the expected result, exited non-zero, or exposed a leak/misconfiguration. Do not work around or downgrade the gate. |
| **BLOCKED** | The check could not be executed because a required prerequisite was unavailable (for example, no public DNS/inbound 80/443 for ACME, or no native Linux host at all). Record the exact blocker. |
| **NOT RUN** | The check has not yet been attempted. This is the starting state for every native Linux gate in section 11. |

A check is **never** PASS because it passed earlier on Docker Desktop/WSL2,
because a mock Judge0 test passed, or because static configuration looks
correct. Record a FAIL and stop sign-off if any required gate fails; fix the
underlying issue, re-run the affected checks, and do not weaken security,
authentication, sandbox settings, TLS validation, or hidden-test protections.

### 0.2 Baseline status entering this handoff

| Item | Status | Note |
| --- | --- | --- |
| Native Linux Docker Engine host availability (2026-12-26 attempt) | **BLOCKED** | Only Windows 11 + local Docker Desktop/WSL2 `npipe` contexts existed. |
| Native Linux deployment/runtime checks in this checklist | **NOT RUN** | No native Linux host was available. |
| Prior Docker Desktop/WSL2 Judge0 `/workers` check | **FAIL** | Returned `available: 0` while two Resque workers consumed submissions; native Linux re-check required. |
| Prior Docker Desktop/WSL2 real five-language Judge0 execution | **BLOCKED** | HTTP 201 then status `13 Internal Error` (missing `/box/<source>`, WSL2 cgroup v1 memory creation failure). Not native Linux evidence. |
| Environment-independent local regression (Windows host) | **PASS** | Local only: lint, typecheck, unit 26/240, integration 30/134 (0 skipped), E2E 26, build, smoke 43, local PostgreSQL 18.7 restore drill, Prisma validate/migrate status, `npm audit` 0 vulnerabilities. Does not satisfy native Linux gates. |

### 0.3 Non-negotiable constraints

1. Use a **genuine native Linux Docker Engine host** (bare metal or Linux VM).
   Do not use Docker Desktop on Windows/macOS or WSL2 as a substitute.
2. Use a **dedicated, disposable acceptance/staging host**, not production.
   The seed and test commands create demo accounts, submissions, progress,
   and a synthetic backup file, and cleanup removes volumes.
3. Never print, commit, paste, or upload `.env` values, tokens, passwords,
   raw `docker compose config` output, session cookies, or unredacted logs.
   Use `docker compose config -q`, not plain `docker compose config`.
4. Do not disable or weaken CSRF, authentication, RBAC, rate limits,
   hidden-test filtering/redaction, network isolation, Judge0 authentication,
   privileged-isolate requirements, resource limits, TLS verification, or
   security headers. Do not mount the Docker socket.
5. Do not use `curl -k` or disable TLS verification for the production overlay
   acceptance run. For a documented private CA, use `--cacert` /
   `NODE_EXTRA_CA_CERTS` and record public ACME as **BLOCKED**, not PASS.
6. Capture evidence as you go and record the four-status result for every gate
   in section 11. Never convert a blocked/skipped check into PASS.
7. Do not mark Phase 7 complete or begin another development phase based on
   this checklist until every required gate is PASS and the record is reviewed.

---

## 1. Prerequisites and host preflight

### 1.1 Required host environment

- Native Linux host (bare metal or Linux VM), kernel with Docker container,
  namespace, cgroup, and privileged-container support.
- Docker Engine 24+ and Docker Compose v2.24.4+ (required for the
  `ports: !override` tag in `docker-compose.prod.yml`).
- Docker access for the deployment user (root, `sudo`, or `docker` group).
- At least 4 GB RAM (8 GB recommended for Java/C++ compilation and two
  Judge0 workers), 2+ CPUs, and 10+ GB free disk for images, volumes, and
  build cache.
- Outbound network access for image pulls/builds and certificate issuance.
- Free host ports 80, 443 (TCP and UDP), and 3000 (or chosen `APP_PORT`) before
  start. Only Caddy should be externally reachable after the production
  overlay starts; port 3000 is loopback-only in the base stack and unpublished
  in the production overlay.
- Tools on the host: `bash`, `curl`, `openssl`, `git`, `sha256sum`, `ss`,
  `psql`/`pg_dump`/`pg_restore` only if you also run local regression, and
  Node.js 20+ (Node 24 is used by the repository images) for the verification
  helper.
- For public ACME issuance: a real public DNS record for `APP_DOMAIN` pointing
  to this host and inbound TCP 80, TCP 443, and UDP 443 reachable from the
  public internet. Firewall all other ports except restricted SSH.
- Repository checkout at the approved commit (the source baseline is
  `a0eb426233bf8e405f61fb5e396313f9f01d5838`; include the approved commit
  containing this checklist) and a clean working tree.
- No other service listening on 80/443/3000; no unrelated untrusted workloads
  on the host (Judge0 runs privileged for isolate).

If public DNS/ingress is unavailable, the ACME gate (NL-25) must be recorded
**BLOCKED**; the rest of the checklist can still be executed with the base
stack or a documented private CA, but Phase 7 sign-off still requires an
explicit decision that ACME is tested or formally remains blocked.

### 1.2 Host preflight commands and expected results

Run from the repository root. Do not continue to deployment if the host is not
native Linux or Docker/Compose versions are below the prerequisites.

```bash
uname -s
uname -r
cat /etc/os-release
! grep -qi microsoft /proc/version && echo "native Linux kernel"
docker context show
docker version --format 'client={{.Client.Version}} server={{.Server.Version}}'
docker compose version
docker info --format 'OSType={{.OSType}} OS={{.OperatingSystem}} Kernel={{.KernelVersion}} Arch={{.Architecture}} CPUs={{.NCPU}} MemoryBytes={{.MemTotal}} CgroupDriver={{.CgroupDriver}} CgroupVersion={{.CgroupVersion}}'
nproc
free -h
df -h / /var/lib/docker
command -v bash curl openssl git sha256sum ss node
node --version
ss -ltn | grep -E ':(80|443|3000)\b' || echo "ports 80/443/3000 free"
stat -fc %T /sys/fs/cgroup
findmnt -t cgroup,cgroup2 || true
ls -ld /sys/fs/cgroup/memory 2>/dev/null || true
```

Expected:

- `uname -s` is `Linux`, `/proc/version` does not contain `microsoft`, and
  `docker info` reports `OSType=linux`, a native Linux distribution/kernel,
  and not Docker Desktop/WSL2. `docker context show` resolves to the local
  native Docker Engine socket (for example `unix:///var/run/docker.sock`), not
  a Windows `npipe`.
- `docker version` reports Engine 24+; `docker compose version` reports
  v2.24.4+.
- Resources and free disk meet 1.1; ports 80/443/3000 are free.
- `node --version` is v20 or newer.
- The kernel/container runtime supports privileged containers and Judge0
  isolate. **Heads-up:** on WSL2 the cgroup v2-only kernel caused Judge0 CE
  1.13.1 to fail creating `/sys/fs/cgroup/memory/box-*`. If this native host
  exposes only cgroup v2 (`cgroup2fs`) and lacks a usable cgroup v1 memory
  hierarchy, configure the host-supported cgroup v1/hybrid hierarchy according
  to the OS vendor documentation or choose a host where isolate works. Do not
  modify the Compose sandbox settings to work around it. If Isolate cgroup
  setup cannot work, record the affected Judge0 gates **BLOCKED** and stop.

For public DNS/ACME acceptance, also verify before deployment:

```bash
export APP_DOMAIN="code.example.edu"   # replace with the real acceptance domain
dig +short A "$APP_DOMAIN"
dig +short AAAA "$APP_DOMAIN"
```

Expected: DNS resolves to this host's public address(es), and an external
client can reach inbound 80/443. If DNS or ingress is unavailable, record
NL-25 as **BLOCKED** and do not claim ACME PASS from a localhost/internal CA
run.

### 1.3 Repository and environment hygiene

```bash
git rev-parse HEAD
git status --short
```

Expected: HEAD is the approved verification commit; working tree is clean
before creating `.env` (which must be ignored by Git). Record the exact SHA in
the evidence. Do not deploy uncommitted source changes.

---

## 2. Environment variables and secrets

### 2.1 Production acceptance `.env`

Create from the template on the acceptance host only:

```bash
cp .env.example .env
chmod 600 .env
```

Generate independent values with `openssl` and put them into `.env`; never
copy command output into logs/reports:

```bash
openssl rand -hex 32   # NEXTAUTH_SECRET (>= 32 chars)
openssl rand -hex 32   # JUDGE0_AUTH_TOKEN
openssl rand -hex 24   # POSTGRES_PASSWORD (hex avoids URL-encoding issues)
openssl rand -hex 24   # JUDGE0_POSTGRES_PASSWORD
openssl rand -hex 24   # JUDGE0_REDIS_PASSWORD
```

Required variables for this acceptance run:

| Variable | Required value |
| --- | --- |
| `APP_DOMAIN` | Real public DNS name for Caddy, e.g. `code.example.edu` (required by production overlay). |
| `NEXTAUTH_URL` | `https://${APP_DOMAIN}` (must match Caddy origin; production rejects non-HTTPS unless loopback escape hatch, which the overlay forces off). |
| `NEXTAUTH_SECRET` | Random ≥32 chars, non-placeholder. |
| `POSTGRES_USER` | Usually `postgres` (default). |
| `POSTGRES_PASSWORD` | Strong URL-safe/hex value, ≥12 chars; required by Compose with no default. |
| `POSTGRES_DB` | Usually `college_code_hub` (default). |
| `JUDGE0_AUTH_TOKEN` | Strong random value; passed to both `web` and `worker`, checked by Judge0 as `X-Auth-Token`. |
| `JUDGE0_POSTGRES_USER` / `JUDGE0_POSTGRES_DB` | Defaults `judge0` / `judge0`. |
| `JUDGE0_POSTGRES_PASSWORD` | Strong random value; required. |
| `JUDGE0_REDIS_PASSWORD` | Strong random value; required. |

Acceptance-only seed variables (the API helper expects the seeded
`sum-of-digits` / "Loops and Number Basics" data):

| Variable | Required value |
| --- | --- |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_NAME` | Bootstrap admin identity. |
| `SEED_ADMIN_PASSWORD` | Strong 12–128 chars with uppercase, lowercase, digit, and special character; not a template placeholder. |
| `SEED_DEMO_PASSWORD` | Strong value meeting the same policy; used for demo student/teacher. |

Run the seed **only on this disposable acceptance host** via the documented
one-shot command with `NODE_ENV=development`; never seed demo accounts on a
real production deployment.

Optional/verification-relevant variables (defaults are in
`.env.example`/Compose; record any override):

- `APP_PORT` (base stack loopback web port, default `3000`; ignored/unpublished
  in the production overlay)
- `WORKER_HEALTH_PORT` (loopback worker health, default `3001`; keep `3001` for this acceptance run because the Compose worker healthcheck hardcodes `http://127.0.0.1:3001/health`)
- `JUDGE0_WORKER_COUNT` (default `2`)
- `JUDGE0_REQUEST_TIMEOUT_MS=15000`, `JUDGE0_POLL_INTERVAL_MS=500`,
  `JUDGE0_POLL_MAX_ATTEMPTS=120`, `JUDGE0_MAX_OUTPUT_CHARS=10000`
- `JUDGE0_LANGUAGE_ID_PYTHON=71`, `JUDGE0_LANGUAGE_ID_C=50`,
  `JUDGE0_LANGUAGE_ID_CPP=54`, `JUDGE0_LANGUAGE_ID_JAVA=62`,
  `JUDGE0_LANGUAGE_ID_JAVASCRIPT=63`
- `SUBMISSION_QUEUE_NAME=code-submissions`,
  `SUBMISSION_QUEUE_PREFIX=college-code-hub`,
  `SUBMISSION_JOB_ATTEMPTS=3`, `SUBMISSION_JOB_BACKOFF_MS=2000`,
  `SUBMISSION_STUCK_TIMEOUT_MS=600000`,
  `SUBMISSION_SWEEP_INTERVAL_MS=60000`,
  `SUBMISSION_WORKER_CONCURRENCY=4`
- Rate/size limits: `SUBMISSION_RUN_RATE_LIMIT=10` per 60s,
  `SUBMISSION_SUBMIT_RATE_LIMIT=5` per 60s,
  `SUBMISSION_MAX_SOURCE_CHARS=65536`,
  `SUBMISSION_MAX_CUSTOM_INPUT_CHARS=10000`
- `LOG_LEVEL=info`, `SESSION_MAX_AGE_SECONDS=28800`

Do **not** set `ALLOW_INSECURE_LOCAL_HTTP=true` for the production overlay; it
is forced to `false` there. Leave it unset/false for this acceptance run.

Host-side helper variables (never write the password to shell history,
evidence files, or reports):

| Variable | Use |
| --- | --- |
| `APP_DOMAIN` | Domain used in `curl`/`openssl` checks and `BASE_URL`. |
| `BASE_URL` | `https://${APP_DOMAIN}` for the authenticated API helper. |
| `STUDENT_EMAIL` | `student@collegecodehub.local` (default in helper). |
| `STUDENT_PASSWORD` | Read interactively with `read -rsp` from `SEED_DEMO_PASSWORD`; never export it into evidence. |
| `NODE_EXTRA_CA_CERTS` | Only if using a documented private CA; path to the CA certificate. Public ACME requires no override. |

### 2.2 Compose configuration validation

```bash
docker compose -f docker-compose.yml config -q
docker compose -f docker-compose.yml config --services
docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q
docker compose -f docker-compose.yml -f docker-compose.prod.yml config --services
```

Expected: all four commands exit `0`. Base services are `postgres`, `redis`,
`migrate`, `judge0-db`, `judge0-redis`, `judge0-server`, `judge0-worker`,
`worker`, `web` (9). Production overlay adds `caddy` (10). Never run plain
`docker compose config` in shared terminals/evidence; it prints secrets.

---

## 3. Build images and verify the base stack

All base-stack commands in this section use `docker compose` without the
production overlay. The acceptance host is disposable; to guarantee clean
volumes before starting, run `docker compose down -v` **only after confirming
this is not a production host**.

### 3.1 Clean build and image hygiene

```bash
docker compose build --pull
docker compose images
docker compose run --rm --no-deps --entrypoint id web
docker compose run --rm --no-deps --entrypoint id worker
docker compose run --rm --no-deps migrate sh -c 'test ! -e /app/.env && echo "no .env in image"'
```

Expected:

- Build exits `0` for `web`, `worker`, `migrate`; `docker compose images`
  lists the locally built images and required base images.
- `web` reports `uid=1001(nextjs)`; `worker` reports `uid=1001(worker)`; never
  `uid=0(root)`.
- Image hygiene check prints `no .env in image`.
- Optional clean rebuild: `docker compose build --no-cache web worker` exits `0`.

### 3.2 Start infrastructure and application; apply migrations; seed

```bash
docker compose up -d --wait --wait-timeout 180 postgres redis judge0-db judge0-redis
docker compose ps
docker compose up -d
sleep 30
docker compose ps -a
```

Expected after startup settles (allow first Judge0 boot/Schema seed to finish):

- `postgres`, `redis`, `judge0-db`, `judge0-redis` are `running (healthy)`.
- `migrate` is `Exited (0)`.
- `web` is `running (healthy)` (Compose check polls `/api/v1/health`).
- `worker` is `running (healthy)` (Compose check polls loopback worker
  `/health` on hardcoded port `3001`; keep `WORKER_HEALTH_PORT=3001` or the
  Compose healthcheck will not match the listener).
- `judge0-server` is `running (healthy)` (Puma TCP probe on 2358; allow start
  period of 60s and retries).
- `judge0-worker` is `running` (no Compose health check; verify logs and
  `/workers` in 3.4).

If `judge0-worker` restarts while Judge0's initial database/schema setup is
still running, wait for `judge0-server` to answer, then run
`docker compose restart judge0-worker` and re-check.

Check migrations:

```bash
docker compose logs migrate
docker compose ps -a migrate
docker compose run --rm migrate npx prisma migrate status
```

Expected:

- `migrate` logs show all seven committed migrations applied on a fresh
  volume (`init_phase1`, `phase2_lab_management`,
  `phase3_assignments_and_problems`, `phase4_submissions_and_progress`,
  `phase5_grading_and_evaluation`, `phase6_leaderboards_notifications`,
  `phase7_submission_timeline_index`), or no pending migrations on re-run.
- `prisma migrate status` reports **7 migrations found** and **Database schema
  is up to date**.

Seed the disposable acceptance database for the API helper:

```bash
docker compose run --rm -e NODE_ENV=development migrate npm run db:seed
```

Expected: output ends with `Seed complete.` and creates the bootstrap admin,
demo teacher/student (`teacher@collegecodehub.local`,
`student@collegecodehub.local`), published problem `sum-of-digits` with
templates for all five languages and one visible (`12345\n -> 15\n`) plus one
hidden (`9080\n -> 17\n`) test, and assignment "Loops and Number Basics".
Record seed exit `0` and counts; do not expose passwords.

### 3.3 Health, startup logs, and secret-log suppression

```bash
curl -fsS "http://127.0.0.1:${APP_PORT:-3000}/api/v1/health"
curl -sS -o /dev/null -w 'dashboard=%{http_code}\n' "http://127.0.0.1:${APP_PORT:-3000}/api/v1/student/dashboard"
curl -sS -o /dev/null -w 'login=%{http_code}\n' "http://127.0.0.1:${APP_PORT:-3000}/login"
docker compose exec -T worker node -e 'fetch("http://127.0.0.1:3001/health").then(async (r) => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })'
docker compose logs --tail=100 judge0-server judge0-worker worker web
```

Expected:

- `/api/v1/health` returns HTTP `200` with `status: "ok"`,
  `services.database: "up"`, `services.redis: "up"`.
- Unauthenticated dashboard API returns `401`; `/login` returns `200`.
- Worker loopback health returns HTTP `200`, `status: "ok"`, uptime and queue
  metadata only (no credentials or job payloads).
- `judge0-server` logs show Rails/Puma listening on `0.0.0.0:2358`;
  `judge0-worker` shows Resque scheduler/workers starting; `worker` logs
  contain `worker.started`; `web` shows Next.js standalone server start.
- Check Judge0 logs for secret-dump markers without printing any values:

```bash
for s in judge0-server judge0-worker; do
  n=$(docker compose logs "$s" 2>&1 | grep -cE 'declare -x|AUTHN_TOKEN=|POSTGRES_PASSWORD=|REDIS_PASSWORD=|SECRET_KEY_BASE=' || true)
  echo "$s secret-dump marker count=$n"
done
docker compose exec -T judge0-server test -f /api/environment && echo "judge0-server /api/environment present"
docker compose exec -T judge0-worker test -f /api/environment && echo "judge0-worker /api/environment present"
```

Expected: both marker counts are `0` and `/api/environment` exists in both
Judge0 containers (kept for isolate, not printed to logs). Any secret marker in
logs is **FAIL**; stop and report an incident/security finding without copying
the raw log line.

### 3.4 Judge0 API, worker availability, config, languages, isolation, and privilege

Run all checks from the `worker` container (the only service attached to both
`app` and `judge0`).

**Judge0 auth, version, config, `/workers`, and language IDs:**

```bash
docker compose exec -T worker node -e '
const base = process.env.JUDGE0_URL;
const token = process.env.JUDGE0_AUTH_TOKEN;
const headers = { "X-Auth-Token": token };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(`${base}/version`, { headers });
      if (response.status === 200) { ready = true; break; }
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
  if (versionResponse.status !== 200 || version.trim() !== "1.13.1") process.exitCode = 1;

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

  const languages = await (await fetch(`${base}/languages`, { headers })).json();
  for (const id of [71, 50, 54, 62, 63]) {
    const language = Array.isArray(languages) ? languages.find((item) => item.id === id) : null;
    console.log(`language ${id}:`, language ? language.name : "MISSING");
    if (!language) process.exitCode = 1;
  }

  let workers = [];
  for (let attempt = 0; attempt < 15; attempt += 1) {
    workers = await (await fetch(`${base}/workers`, { headers })).json();
    if (Array.isArray(workers) && workers.some((queue) => queue.available > 0)) break;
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

- Unauthenticated `GET /version` = HTTP `401`.
- Authenticated `GET /version` = HTTP `200`, body `1.13.1`.
- `config_info` matches: `enable_network=false`,
  `allow_enable_network=false`, `enable_callbacks=false`,
  `max_cpu_time_limit=30`, `max_wall_time_limit=60`,
  `max_memory_limit=1048576`, `max_queue_size=100`.
- Language IDs `71` Python, `50` C, `54` C++, `62` Java, `63` JavaScript are
  present (expected names bundled in Judge0 CE 1.13.1: Python 3.8.1,
  GCC 9.2.0, GCC 9.2.0, OpenJDK 13.0.1, Node.js 12.14.0).
- `/workers` returns a non-empty array with at least one queue having
  `available > 0` (with `JUDGE0_WORKER_COUNT=2`, expect two available workers
  once settled). **This gate previously FAILED on Docker Desktop/WSL2**
  (`available: 0` while Resque workers processed jobs). If it fails on native
  Linux, record **FAIL**; do not treat successful job consumption as a
  substitute for this API gate and do not weaken `/workers` expectations.

**Port publishing and network topology (base stack):**

```bash
docker compose port web 3000
docker compose port judge0-server 2358 || true
docker network inspect college-code-hub_judge0 --format 'judge0 internal={{.Internal}}'
docker network inspect college-code-hub_app --format 'app internal={{.Internal}}'
curl -sS --max-time 3 http://127.0.0.1:2358/version || echo "judge0 not reachable from host"
ss -ltn | grep ":${APP_PORT:-3000}\b" || true
```

Expected:

- `web` maps to `127.0.0.1:3000` (or loopback `:${APP_PORT}`), not `0.0.0.0`.
- `judge0-server` has no published host port (empty output/error); host
  request to `127.0.0.1:2358` fails (connection refused/timeout and the
  fallback message prints).
- `judge0 internal=true`; `app internal=false`.
- Host listener for 3000 is loopback only.

**Only worker can reach Judge0; Judge0 cannot resolve app hosts:**

```bash
docker compose exec -T worker sh -c 'getent hosts judge0-server judge0-db judge0-redis postgres redis'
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
})().catch((error) => { console.error(error.message); process.exit(1); });
'
for h in postgres redis; do
  docker compose exec -T judge0-server sh -c "getent hosts $h >/dev/null 2>&1 && echo 'UNEXPECTED reachable $h' || echo 'blocked $h'"
done
```

Expected:

- From `worker`, all five hostnames resolve.
- From `web`, all three Judge0 targets fail to resolve (`ENOTFOUND`/`EAI_AGAIN`)
  and the command exits `0`.
- From `judge0-server`, `postgres` and `redis` are blocked (cannot resolve).

**Judge0 network-enabled submission rejection (`422`):**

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
  if (response.status !== 422 || !body.includes("enabling network is not allowed")) process.exitCode = 1;
})().catch((error) => { console.error(error.message); process.exit(1); });
'
```

Expected: HTTP `422`, body contains `enabling network is not allowed`.

**Redis authentication and privilege boundary:**

```bash
docker compose exec -T judge0-redis sh -c 'redis-cli ping'
docker compose exec -T judge0-redis sh -c 'redis-cli -a "$JUDGE0_REDIS_PASSWORD" --no-auth-warning ping'
docker compose exec -T redis redis-cli ping
docker inspect "$(docker compose ps -q judge0-server)" --format 'judge0-server privileged={{.HostConfig.Privileged}}'
docker inspect "$(docker compose ps -q judge0-worker)" --format 'judge0-worker privileged={{.HostConfig.Privileged}}'
docker inspect "$(docker compose ps -q worker)" --format 'worker privileged={{.HostConfig.Privileged}}'
docker inspect "$(docker compose ps -q web)" --format 'web privileged={{.HostConfig.Privileged}}'
docker compose exec -T web id
docker compose exec -T worker id
grep -n 'docker.sock' docker-compose.yml docker-compose.prod.yml || echo "no docker.sock mount in Compose"
```

Expected:

- `judge0-redis` without password: `NOAUTH Authentication required.`; with
  `JUDGE0_REDIS_PASSWORD`: `PONG`.
- Application `redis`: `PONG`.
- `judge0-server` and `judge0-worker`: `privileged=true` (isolate
  requirement). `worker` and `web`: `privileged=false`.
- `web` uid `1001(nextjs)`; `worker` uid `1001(worker)`.
- No `/var/run/docker.sock` mount in either Compose file.

---

## 4. Production TLS overlay, Caddy HTTPS, and ACME

Switch from the base stack to the production overlay while keeping named
volumes/data (do **not** use `down -v` here). All commands in this section and
later use the overlay; define a shell helper first:

```bash
dc() { docker compose -f docker-compose.yml -f docker-compose.prod.yml "$@"; }
```

### 4.1 Start the production overlay

```bash
docker compose down
dc up -d --build
dc ps -a
dc logs --tail=150 migrate
dc logs --tail=150 caddy
```

Expected:

- Base-stack containers are removed without deleting named volumes.
- `migrate` exits `0` (7 migrations already applied / schema up to date).
- `postgres`, `redis`, `judge0-db`, `judge0-redis`, `web`, `worker`, and
  `judge0-server` are `running (healthy)`; `judge0-worker` is `running`;
  `caddy` is `running` (Caddy waits for `web` healthy).
- Caddy log reports certificate issuance/obtaining for `${APP_DOMAIN}` with no
  ACME errors (or clear ACME failure if DNS/ingress is not ready — record
  BLOCKED/FAIL accordingly).

Verify production port exposure and non-secret env values:

```bash
dc port web 3000 || true
dc port caddy 80
dc port caddy 443
ss -ltn | grep -E ':(80|443|3000)\b' || true
dc exec -T web sh -c 'printf "NEXTAUTH_URL=%s\nALLOW_INSECURE_LOCAL_HTTP=%s\n" "$NEXTAUTH_URL" "$ALLOW_INSECURE_LOCAL_HTTP"'
dc exec -T worker sh -c 'printf "NEXTAUTH_URL=%s\nALLOW_INSECURE_LOCAL_HTTP=%s\n" "$NEXTAUTH_URL" "$ALLOW_INSECURE_LOCAL_HTTP"'
dc exec -T web id
dc exec -T worker id
```

Expected:

- `web` has **no** published host port (command prints nothing or reports no
  mapping); `caddy` publishes 80 and 443 (and 443/udp in `dc ps`).
- Host listeners show only Caddy on 80/443; no host listener on 3000.
- `web` and `worker` have `NEXTAUTH_URL=https://${APP_DOMAIN}` and
  `ALLOW_INSECURE_LOCAL_HTTP=false`; `web`/`worker` remain uid 1001.

### 4.2 Public DNS and ACME certificate verification

Run the curl/OpenSSL checks without `-k`/`--insecure`. If the host cannot
hairpin to its public IP through NAT, run the URL checks from an external
client that has the public CA trust store; keep the host-side Caddy logs and
port checks as evidence.

```bash
dig +short A "$APP_DOMAIN"
dig +short AAAA "$APP_DOMAIN"
dc logs caddy 2>&1 | grep -Ei 'acme|certificate|obtain|error' | tail -n 60
curl -fsS "https://${APP_DOMAIN}/api/v1/health"
openssl s_client -connect "${APP_DOMAIN}:443" -servername "${APP_DOMAIN}" -verify_return_error </dev/null \
  | grep -E 'Verify return code|subject=|issuer='
```

Expected:

- DNS resolves to the acceptance host's public address(es); Caddy logs show a
  successful certificate issuance for `${APP_DOMAIN}` from a public CA (or
  the approved ACME issuer), with no ACME challenge errors.
- `curl -fsS https://${APP_DOMAIN}/api/v1/health` succeeds (HTTP 200 JSON with
  `database: up`, `redis: up`) **without** disabling certificate validation.
- OpenSSL reports `Verify return code: 0 (ok)` and subject/issuer matching the
  public domain/certificate.
- If public DNS/ACME is unavailable, record NL-25 **BLOCKED** with the exact
  reason. A localhost/internal CA test is not public ACME evidence.

### 4.3 HTTPS redirect, HSTS/CSP headers, nonce CSP, secure cookies

```bash
curl -sS -o /dev/null -D - "http://${APP_DOMAIN}/api/v1/health" | sed -n '1,12p'
curl -fsS -D - -o /dev/null "https://${APP_DOMAIN}/api/v1/health"
for i in 1 2; do
  curl -fsS -D - -o /dev/null "https://${APP_DOMAIN}/login" | grep -i '^content-security-policy'
done
```

Expected:

- HTTP request returns `308 Permanent Redirect` to
  `https://${APP_DOMAIN}/api/v1/health`.
- HTTPS `/api/v1/health` returns HTTP 200 with
  `Strict-Transport-Security: max-age=31536000; includeSubDomains`, API CSP
  (strict `default-src 'none'` policy), and **no** `Server` header.
- `/login` returns per-request nonce CSP with `'strict-dynamic'`, no
  `'unsafe-eval'`; the two responses use different nonces.

Verify secure session cookies and login through Caddy without printing cookie
values. Save this script outside the repo and run it with the environment
variables from section 2:

```bash
export BASE_URL="https://${APP_DOMAIN}"
export STUDENT_EMAIL="student@collegecodehub.local"
read -rsp "Student password (SEED_DEMO_PASSWORD from .env): " STUDENT_PASSWORD
echo
export STUDENT_PASSWORD

cat > /tmp/verify-caddy-cookies.mjs <<'NODE'
const base = process.env.BASE_URL;
const email = process.env.STUDENT_EMAIL;
const password = process.env.STUDENT_PASSWORD;
const jar = new Map();

function capture(response) {
  for (const raw of response.headers.getSetCookie()) {
    console.log("set-cookie:", raw.replace(/=([^;]+)/, "=<redacted>"));
    const pair = raw.split(";", 1)[0] ?? "";
    const separator = pair.indexOf("=");
    if (separator > 0) {
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      if (!value || /max-age=0/i.test(raw)) jar.delete(name);
      else jar.set(name, value);
    }
  }
}

async function request(path, init = {}) {
  const headers = new Headers(init.headers);
  if (jar.size > 0) {
    headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
  }
  const response = await fetch(`${base}${path}`, { redirect: "manual", ...init, headers });
  capture(response);
  return response;
}

(async () => {
  const csrfBody = await (await request("/api/auth/csrf")).json();
  const form = new URLSearchParams({
    csrfToken: csrfBody.csrfToken,
    email,
    password,
    callbackUrl: `${base}/`,
    json: "true",
  });
  const login = await request("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  console.log("login status:", login.status);
  if (login.status >= 400) process.exitCode = 1;
  const session = await (await request("/api/auth/session")).json();
  const matches = session?.user?.email?.toLowerCase() === email.toLowerCase();
  console.log("session email matches:", matches, "role:", session?.user?.role ?? "none");
  if (!matches) process.exitCode = 1;
})().catch((error) => { console.error(error.message); process.exit(1); });
NODE

node /tmp/verify-caddy-cookies.mjs
rm -f /tmp/verify-caddy-cookies.mjs
unset STUDENT_PASSWORD
```

Expected:

- Cookies `__Host-next-auth.csrf-token` and
  `__Secure-next-auth.session-token` (and callback URL cookie) are marked
  `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`; values are redacted in output.
- Login status is `< 400`; session email matches `student@collegecodehub.local`
  with role `STUDENT`.
- If a documented private CA is used instead of public ACME, set
  `NODE_EXTRA_CA_CERTS=/path/to/private-ca.pem` and
  `curl --cacert /path/to/private-ca.pem`; never use `-k`.

### 4.4 Proxy-header overwrite and HTTP `NEXTAUTH_URL` rejection

Proxy-header overwrite check through Caddy (nonexistent account avoids demo
lockout; valid CSRF flow reaches login rate limiting):

```bash
SPOOF_IP="203.0.113.99"
CSRF="$(curl -fsS -c /tmp/cch-csrf.txt "https://${APP_DOMAIN}/api/auth/csrf" \
  | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).csrfToken')"
curl -sS -o /dev/null -b /tmp/cch-csrf.txt \
  -H "X-Real-IP: ${SPOOF_IP}" \
  -H "X-Forwarded-For: ${SPOOF_IP}" \
  -H "X-Forwarded-Proto: http" \
  --data-urlencode "csrfToken=${CSRF}" \
  --data-urlencode "email=nobody-verification@example.invalid" \
  --data-urlencode "password=Invalid#Password123" \
  --data-urlencode "callbackUrl=https://${APP_DOMAIN}/" \
  --data-urlencode "json=true" \
  "https://${APP_DOMAIN}/api/auth/callback/credentials"
rm -f /tmp/cch-csrf.txt
keys="$(dc exec -T redis redis-cli --scan --pattern 'rl:login:ip:*' | tr -d '\r')"
total="$(printf '%s\n' "$keys" | grep -c '^rl:login:ip:' || true)"
spoofed="$(printf '%s\n' "$keys" | grep -cF "$SPOOF_IP" || true)"
echo "login-ip keys=${total} spoofed=${spoofed}"
if [ "$total" -ge 1 ] && [ "$spoofed" -eq 0 ]; then echo "PASS: proxy header overwrite"; else echo "FAIL: proxy header overwrite"; fi
```

Expected: at least one `rl:login:ip:*` key exists for the real peer address
seen by Caddy, and zero keys contain `203.0.113.99`; output ends with
`PASS: proxy header overwrite`.

Runtime check that production rejects an HTTP `NEXTAUTH_URL` (run as a
one-off worker container with the same environment; no secrets printed):

```bash
dc run --rm --no-deps -e NEXTAUTH_URL=http://insecure.example \
  --entrypoint node worker node_modules/tsx/dist/cli.mjs -e '
const { getEnv } = require("./src/env.ts");
try {
  getEnv();
  console.error("FAIL: production accepted HTTP NEXTAUTH_URL");
  process.exit(1);
} catch (error) {
  console.log("PASS:", error instanceof Error ? error.message : String(error));
}
'
```

Expected: exit `0`, output contains `PASS:` and
`NEXTAUTH_URL must use https in production`; the one-off container exits. If it
accepts the URL or hangs starting, record **FAIL**.

---

## 5. Real Judge0 execution: five languages and hidden tests

Copy the Node verification helper from
[Appendix A of `docker-verification.md`](docker-verification.md#appendix-a-api-verification-helper)
to `/tmp/verify-phase4.mjs` on the Docker host (Node 20+, no npm
dependencies). This helper talks to the real application over HTTPS, which
enqueues BullMQ jobs and invokes the real Judge0 CE sandbox; it is **not** a
mock.

Set the helper environment (use the production HTTPS origin; never print the
password or store it in evidence):

```bash
export BASE_URL="https://${APP_DOMAIN}"
export STUDENT_EMAIL="student@collegecodehub.local"
read -rsp "Student password (SEED_DEMO_PASSWORD from .env): " STUDENT_PASSWORD
echo
export STUDENT_PASSWORD
# If using a documented private CA, also:
# export NODE_EXTRA_CA_CERTS=/path/to/private-ca.pem
```

### 5.1 Five-language Run matrix and graded Submit

```bash
node /tmp/verify-phase4.mjs
```

Expected output (time/memory values vary; all assertions must pass):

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

Required per-language PASS evidence: each real Run reaches `ACCEPTED`,
`isRunOnly: true`, `stdout === "15\n"`, `passedTests === 1`,
`totalTests === 1`. Record Python (71), C (50), C++ (54), Java (62), and
JavaScript (63) separately. A failure in any language is **FAIL** for that
language; capture sanitized Judge0 server/worker logs (no source/hidden
content) and investigate without weakening sandbox settings. Do not treat
mock Judge0 tests or earlier Docker Desktop/WSL2 probes as live execution
evidence.

For the graded Python Submit, verify: `ACCEPTED`, `passedTests === 2`,
`totalTests === 2`, hidden result (order 2) exposes only
`order`/`verdict`/`executionTimeMs`/`memoryKb` (no `stdout`, `stderr`, or
`testCaseId`), and graded top-level `stdout`/`stderr`/`customInput` are `null`.
Workspace API must expose only the visible test, `hiddenTestCount: 1`, and
progress `SOLVED` with no hidden seed content.

### 5.2 Hidden-test database and log verification

Server-side seed data:

```bash
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
SELECT p.slug, tc."order", tc."isHidden"
FROM "TestCase" tc
JOIN "Problem" p ON p.id = tc."problemId"
WHERE p.slug = 'sum-of-digits'
ORDER BY tc."order";
SQL
```

Expected: two rows exist for `sum-of-digits`; order 1 visible
(`isHidden = f`), order 2 hidden (`isHidden = t`). Record counts/isHidden
flags; avoid pasting hidden payloads into reports beyond the documented seed
verification.

Hidden result storage redaction:

```bash
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
SELECT COUNT(*) AS hidden_results,
       COUNT(*) FILTER (WHERE "stdout" IS NOT NULL OR "stderr" IS NOT NULL) AS hidden_with_output
FROM "SubmissionResult"
WHERE "isHiddenSnapshot" = true;
SQL
```

Expected after the graded Submit: `hidden_results >= 1` and
`hidden_with_output = 0`.

Log hygiene:

```bash
dc logs web worker | grep -F '9080' || echo 'no hidden test content in logs'
dc logs web worker | grep -F 'verification-runtime-error' || echo 'no source content in logs'
```

Expected: both print the `no ...` message (no matches). Any hidden test
content, hidden expected output, or submitted source snippet in logs is
**FAIL**.

---

## 6. Sandbox network isolation, resource limits, validation, and rate limits

### 6.1 Real sandbox limit checks (`limits` mode)

Wait **at least 60 seconds** after the five-language matrix completes (the
default Run quota is 10 per 60 seconds; matrix uses 5 Runs), then run:

```bash
sleep 60
node /tmp/verify-phase4.mjs limits
```

Expected results (each is a real Judge0 isolate submission through the app):

| Check | Expected result |
| --- | --- |
| Compilation error (C) | Verdict `COMPILATION_ERROR` with non-empty `compileOutput`. |
| Runtime error (Python) | Verdict `RUNTIME_ERROR`. |
| Time limit (Python infinite loop) | Verdict `TIME_LIMIT_EXCEEDED` within the ~2s wall limit; helper asserts <30s total, not a 60s polling timeout. |
| Network blocked (Python socket connect to `1.1.1.1:53`) | Verdict `ACCEPTED`; stdout starts `network-blocked:` and never contains `network-enabled`. |
| Memory limit (Python 200 MB allocation) | Verdict `RUNTIME_ERROR` or `MEMORY_LIMIT_EXCEEDED`, never `ACCEPTED`. Judge0 CE 1.13.1 may map cgroup OOM kill to `RUNTIME_ERROR`; that is expected. |
| Output truncation (15,000 `A` chars) | Verdict `ACCEPTED`; stdout starts with `A`×100, ends with `\n...[output truncated]`, length ≤11,000. |

Together with section 3.4 (`enable_network=false`,
`allow_enable_network=false`, `422` on `enable_network: true`, internal
`judge0` network, only `worker` dual-homed, `web`/Judge0 isolation, host
unreachable Judge0), this is the sandbox network isolation and resource-limit
evidence. Any failure is **FAIL**; do not disable or loosen limits to make a
check pass.

### 6.2 Validation and rate-limit checks

Wait **at least 60 seconds** after `limits` before the rate check; run
validation first (no Judge0 jobs enqueued):

```bash
node /tmp/verify-phase4.mjs validation
```

Expected:

| Check | Expected HTTP | Expected error code |
| --- | --- | --- |
| Missing `Origin`/`Referer` on Run | `403` | `CSRF_ORIGIN_MISSING` |
| Cross-site `Origin: https://evil.example` | `403` | `CSRF_ORIGIN_MISMATCH` |
| `Content-Type: text/plain` | `415` | `UNSUPPORTED_MEDIA_TYPE` |
| Source code 70,000 characters (>65,536) | `422` | `VALIDATION_ERROR` |
| Custom input 10,001 characters (>10,000) | `422` | `VALIDATION_ERROR` |

Rate-limit check (**run last**, after waiting 60 seconds with no other Run
calls; it deliberately exhausts the demo student's Run quota):

```bash
sleep 60
node /tmp/verify-phase4.mjs rate
```

Expected: Runs 1–10 return HTTP `201`; Run 11 returns HTTP `429` with
`error.code = "RATE_LIMITED"` and a numeric `Retry-After` header. Submit quota
is separate (5 per 60 seconds). Wait the indicated `Retry-After` before any
more Run requests.

---

## 7. Queue recovery (worker and Judge0 outage)

All commands use the real Redis queue, real worker, and real Judge0; use the
`dc` overlay helper from section 4 and the helper environment from section 5.
Allow 60 seconds between batches that create runs to stay under the per-user
Run quota (recovery A/B/C create four Run submissions total).

### 7.1 Check A — queued job survives a stopped/restarted worker

```bash
dc stop worker
dc logs --tail=20 worker
SUBMISSION_ID="$(node /tmp/verify-phase4.mjs submit-one)"
echo "submission=$SUBMISSION_ID"
sleep 3
node /tmp/verify-phase4.mjs status "$SUBMISSION_ID"
dc start worker
node /tmp/verify-phase4.mjs poll "$SUBMISSION_ID"
dc logs --tail=40 worker
```

Expected:

- `submit-one` prints only the new submission UUID while worker is stopped.
- `status` prints `PENDING` (job persisted in Redis; API returns PENDING, not a
  queue failure).
- After `dc start worker`, `poll` reaches `ACCEPTED` with `passed=1/1`;
  worker logs include `worker.started`. Graceful stop logs
  `worker.shutting_down` (SIGTERM path).

### 7.2 Check B — Judge0 outage retries, ends in `SYSTEM_ERROR`, and recovers

```bash
dc stop judge0-server
FAIL_ID="$(node /tmp/verify-phase4.mjs submit-one)"
node /tmp/verify-phase4.mjs poll "$FAIL_ID" SYSTEM_ERROR
dc logs --tail=120 worker | grep -E 'worker\.judge_submission\.(retry|system_error)'
dc start judge0-server
until dc exec -T worker node -e 'fetch(process.env.JUDGE0_URL + "/version", { headers: { "X-Auth-Token": process.env.JUDGE0_AUTH_TOKEN } }).then((r) => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))'; do
  echo "waiting for Judge0..."
  sleep 2
done
RECOVERED_ID="$(node /tmp/verify-phase4.mjs submit-one)"
node /tmp/verify-phase4.mjs poll "$RECOVERED_ID"
```

Expected:

- Worker retries transient Judge0 connection failure with exponential backoff:
  logs show two `worker.judge_submission.retry` entries (attempts 1 and 2),
  then `worker.judge_submission.system_error`.
- `poll` reaches terminal `SYSTEM_ERROR` (not left PENDING/RUNNING).
- After Judge0 restarts and authenticated `/version` returns 200, a new
  submission reaches `ACCEPTED` with `passed=1/1`.

### 7.3 Check C — stale `RUNNING` row reaped as `SYSTEM_ERROR`

```bash
dc stop worker
STUCK_ID="$(node /tmp/verify-phase4.mjs submit-one)"
echo "stuck submission=$STUCK_ID"
export STUCK_ID
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<SQL
UPDATE "Submission"
SET status = 'RUNNING',
    "submittedAt" = now() - interval '40 minutes',
    "startedAt" = now() - interval '40 minutes'
WHERE id = '${STUCK_ID}';
SELECT id, status, "startedAt" FROM "Submission" WHERE id = '${STUCK_ID}';
SQL

export SUBMISSION_STUCK_TIMEOUT_MS=30000
export SUBMISSION_SWEEP_INTERVAL_MS=5000
dc up -d --force-recreate worker
unset SUBMISSION_STUCK_TIMEOUT_MS SUBMISSION_SWEEP_INTERVAL_MS
sleep 10
node /tmp/verify-phase4.mjs status "$STUCK_ID"
dc logs --tail=50 worker | grep -E 'worker\.(stuck_submissions_reaped|started)'
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<SQL
SELECT status, "passedTests", ("stdout" IS NULL) AS stdout_null,
       ("stderr" IS NULL) AS stderr_null, ("completedAt" IS NOT NULL) AS completed
FROM "Submission" WHERE id = '${STUCK_ID}';
SQL
```

Expected:

- `status` prints `SYSTEM_ERROR`.
- Worker logs include `worker.started` and
  `worker.stuck_submissions_reaped` (count 1).
- Row shows `SYSTEM_ERROR`, `passedTests = 0`, stdout/stderr null,
  `completedAt` not null. Fresh `RUNNING` rows are untouched; stale rows are
  not automatically requeued (student may submit again).

Restore default worker timeout/sweep settings and verify:

```bash
dc up -d --force-recreate worker
dc logs --tail=30 worker
dc exec -T worker sh -c 'printf "stuck_timeout=%s sweep_interval=%s\n" "$SUBMISSION_STUCK_TIMEOUT_MS" "$SUBMISSION_SWEEP_INTERVAL_MS"'
```

Expected: `worker.started` with default environment
`stuck_timeout=600000 sweep_interval=60000`.

---

## 8. Docker-mode backup, restore, and retention

Run against the running Compose `postgres` service (production overlay only;
never restore into the live application database during a drill). If
`POSTGRES_USER`/`POSTGRES_DB` differ from defaults, export those exact values
for the scripts too. Define:

```bash
export BACKUP_DIR="/var/backups/college-code-hub-verification"
export COMPOSE_FILES="docker-compose.yml -f docker-compose.prod.yml"
mkdir -p "$BACKUP_DIR"
```

### 8.1 Backup

```bash
bash scripts/backup-postgres.sh --docker \
  --output-dir "$BACKUP_DIR" \
  --retention-days 14 \
  --compose-files "$COMPOSE_FILES"
latest="$(ls -1t "$BACKUP_DIR"/college_code_hub_*.dump | head -n 1)"
echo "archive=$(basename "$latest")"
ls -l "$BACKUP_DIR"
```

Expected:

- Exit `0`; creates `college_code_hub_<timestamp>.dump` and `.sha256`;
  prints `Backup complete: ...` with byte size and retention `14d`.
- Archive validation (`pg_restore --list` inside Compose postgres) passes.
- Record archive filename, size, and checksum verification; never include
  database contents.

### 8.2 Fresh-target restore and verification

```bash
dc exec -T postgres sh -c 'dropdb --if-exists -U "$POSTGRES_USER" college_code_hub_restore && createdb -U "$POSTGRES_USER" college_code_hub_restore'

# Capture source counts with the same query used by restore-postgres.sh
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT '"'"'migrations='"'"' || (SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL) || '"'"' users='"'"' || (SELECT count(*) FROM \"User\") || '"'"' departments='"'"' || (SELECT count(*) FROM \"Department\") || '"'"' labs='"'"' || (SELECT count(*) FROM \"Lab\") || '"'"' problems='"'"' || (SELECT count(*) FROM \"Problem\") || '"'"' assignments='"'"' || (SELECT count(*) FROM \"Assignment\") || '"'"' submissions='"'"' || (SELECT count(*) FROM \"Submission\")"'

bash scripts/restore-postgres.sh --docker \
  --database college_code_hub_restore \
  --compose-files "$COMPOSE_FILES" \
  "$latest"
```

Expected:

- Script verifies `.sha256` (`OK`), validates archive with
  `pg_restore --list`, restores with `--no-owner --no-privileges
  --exit-on-error`, exit `0`.
- Restore verification counts match the source counts captured immediately
  before backup/restore for `migrations`, `users`, `departments`, `labs`,
  `problems`, `assignments`, and `submissions`; `migrations=7` (no data loss
  between source and restore). Record both source and restored count lines.

Verify restored schema/index and hidden-test rows:

```bash
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d college_code_hub_restore -v ON_ERROR_STOP=1' <<'SQL'
SELECT count(*) AS finished_migrations FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;
SELECT indexname FROM pg_indexes WHERE indexname = 'Submission_submittedAt_id_idx';
SELECT count(*) AS hidden_tests FROM "TestCase" WHERE "isHidden" = true;
SQL
```

Expected: `finished_migrations = 7`; `Submission_submittedAt_id_idx` present;
`hidden_tests = 2` (from the acceptance seed) or the exact source count;
restored seed/problem/assignment data preserved.

### 8.3 `--clean` restore and retention pruning

`--clean` drops/recreates objects in the drill database only; confirm target is
`college_code_hub_restore`, never the live DB.

```bash
bash scripts/restore-postgres.sh --docker \
  --database college_code_hub_restore \
  --clean \
  --compose-files "$COMPOSE_FILES" \
  "$latest"
```

Expected: exit `0`, checksum/archive validation and verification counts pass
again on the existing target.

Retention pruning check with a synthetic old archive/checksum pair:

```bash
touch -d '2020-01-01' \
  "$BACKUP_DIR/college_code_hub_20200101T000000Z.dump" \
  "$BACKUP_DIR/college_code_hub_20200101T000000Z.dump.sha256"
bash scripts/backup-postgres.sh --docker \
  --output-dir "$BACKUP_DIR" \
  --retention-days 14 \
  --compose-files "$COMPOSE_FILES"
test ! -e "$BACKUP_DIR/college_code_hub_20200101T000000Z.dump"
test ! -e "$BACKUP_DIR/college_code_hub_20200101T000000Z.dump.sha256"
echo "PASS: retention pruning"
ls -1 "$BACKUP_DIR"
```

Expected: new backup succeeds, synthetic 2020 `.dump` and `.sha256` are
removed, newer archives remain. (Only the synthetic pair is old; do not age
real newer backups.)

---

## 9. Native Linux host regression rerun (section 12.5 item 7)

Run this in a separate checkout/working copy or before preparing the Compose
production `.env` so test credentials/databases never point at the Compose
production volumes or public deployment. Use host PostgreSQL 17 and Redis 7+
on loopback (or equivalent local test services) and a dedicated test database
whose name contains `test`; install Node 24/20+ dependencies and Playwright
Chromium. Never reuse the Compose production `.env` values for these commands.

```bash
npm ci
npx prisma generate
npx prisma validate
npm run lint
npm run typecheck
npm run test:unit
```

Expected at this checkpoint (record exact actual counts; deviations require
explanation/new baseline, not silent acceptance): `prisma validate` valid;
lint exit `0` with 0 warnings; typecheck exit `0`; unit **26 files / 240
tests** passed.

Integration/E2E (export local test DB/Redis URLs; examples assume localhost
defaults—replace as needed):

```bash
export TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/college_code_hub_test?schema=public"
export REDIS_URL="redis://127.0.0.1:6379"
export LIVE_BULLMQ_REDIS_URL="redis://127.0.0.1:6379/15"
export E2E_REDIS_URL="redis://127.0.0.1:6379"
export ALLOW_INSECURE_LOCAL_HTTP="true"   # loopback-only local E2E/smoke; never Compose prod
npm run test:integration
npm run test:e2e
npm run build
```

Expected: integration **30 files / 134 tests passed, 0 skipped** (live BullMQ
tests run when Redis 7+ is reachable); E2E **26 passed** (includes
`pretest:e2e` production build; Playwright Chromium installed); explicit
`npm run build` exits `0`. The E2E mock Judge0 tests validate application
plumbing only, not real Judge0 sandbox execution.

Local smoke against a production build and seeded local test database:

```bash
# In terminal 1, with DATABASE_URL=$TEST_DATABASE_URL, local REDIS_URL,
# NEXTAUTH_URL=http://localhost:3000, ALLOW_INSECURE_LOCAL_HTTP=true, and
# seeded SEED_* credentials in the environment:
npx prisma migrate deploy
npm run db:seed
npm run start

# In terminal 2, with the same DATABASE_URL/REDIS_URL/SEED_* environment:
npm run smoke
```

Expected: `npm run smoke` reports **43 checks passed** and cleans up its
throwaway account. Optionally `SMOKE_LIVE_EXECUTION=true` against a running
real worker/Judge0 adds a real five-language `ok` execution check for each
language; record it separately from the 43 baseline checks.

Other regression gates (run against local test/perf databases or the
acceptance server, never production data):

```bash
npx prisma migrate status
npm audit --json
# Load/query/queue checks with local test/perf env per .env.example:
# PERF_DATABASE_URL must name a test/perf database; LOAD_BASE_URL points to a
# running seeded server; QUEUE_LOAD_DATABASE_URL/QUEUE_LOAD_REDIS_URL are
# dedicated perf/test targets.
npm run perf:query-plan
npm run perf:load
npm run perf:queue
```

Expected at this checkpoint: `prisma migrate status` 7 migrations up to date;
`npm audit --json` all severities `0`; query-plan 37 queries with 0 unexpected
large sequential scans; load test error rate within configured threshold
(record requests/p95/errors); queue load reaches all jobs `ACCEPTED` against
mock Judge0 (record jobs/s, failures, queue states; not real Judge0 evidence).
The optional Docker-mode smoke against Compose is not required if host smoke
and the real-Judge0 matrix above both pass; if run, use a container attached
to the running Compose app network with the seeded Compose DB/Redis and record
the exact command—do not claim smoke ran in Compose unless it actually did.

---

## 10. Evidence collection, sanitation, and cleanup

### 10.1 Evidence to collect for every gate

Store evidence outside the repository, for example:

```bash
export EVIDENCE_DIR="$HOME/phase7-native-evidence-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$EVIDENCE_DIR"
date -u +%Y-%m-%dT%H:%M:%SZ | tee "$EVIDENCE_DIR/started-at.txt"
git rev-parse HEAD | tee "$EVIDENCE_DIR/commit.txt"
uname -srm | tee "$EVIDENCE_DIR/host-kernel.txt"
docker version --format 'client={{.Client.Version}} server={{.Server.Version}}' | tee "$EVIDENCE_DIR/docker-version.txt"
docker compose version | tee -a "$EVIDENCE_DIR/docker-version.txt"
```

Collect, at minimum:

- Exact host/OS/kernel, Docker Engine and Compose versions, architecture,
  CPU/RAM/disk, commit SHA, UTC start/end timestamps, command exit codes.
- Sanitized command output for every gate in section 11 (including exact
  error messages for FAIL/BLOCKED, not just summaries).
- Image IDs/tags and container `ps` states (not raw compose config/env).
- Judge0 `/version`, `/config_info`, `/workers` JSON (worker metadata only),
  language IDs, and sanitized Judge0/worker logs for the five-language,
  sandbox-limit, and recovery checks.
- Matrix output showing each Python/C/C++/Java/JavaScript Run `ACCEPTED`
  1/1 and graded Submit `ACCEPTED` 2/2, hidden-result redaction and progress
  `SOLVED`; SQL counts/flags and log-grep results for hidden-test checks.
- Limit-check verdicts/output snippets (compile/runtime/TLE/network
  blocked/memory/output truncation); validation HTTP codes/codes; rate-limit
  429 + `Retry-After`; recovery A/B/C statuses and log markers.
- Caddy ACME issuance log excerpt, certificate subject/issuer/verify result,
  HTTPS headers/CSP/cookie-attribute evidence (cookie values redacted),
  proxy-overwrite key counts, HTTP NEXTAUTH_URL rejection output.
- Backup/restore archive filename/size/checksum, source and restored counts,
  index/migration/hidden-test queries, `--clean` result, retention prune
  result (no database dumps committed to repo).
- Native Linux host regression counts/results and `npm audit` summary.

### 10.2 Secret/evidence hygiene

Before finalizing evidence, review every file and remove/redact any secret,
password, token, session cookie value, `.env` content, private key, or
unnecessary personal data. Scan for obvious markers (review any hits; do not
paste matched values into reports):

```bash
grep -RInE 'NEXTAUTH_SECRET=|JUDGE0_AUTH_TOKEN=|POSTGRES_PASSWORD=|JUDGE0_(POSTGRES|REDIS)_PASSWORD=|BEGIN (RSA|EC|OPENSSH|DSA) PRIVATE KEY|__Secure-next-auth\.session-token=[A-Za-z0-9._-]{8,}' \
  "$EVIDENCE_DIR" && echo "REVIEW: possible secret marker found" || echo "no obvious secret markers found"
```

Never store evidence inside the repository or commit it. Record evidence
locations in the verification record (section 11) rather than embedding
sensitive output.

### 10.3 Cleanup (disposable acceptance host only)

After evidence capture and review, stop and remove the acceptance stack and
its test data on the disposable host:

```bash
dc down -v --rmi local
rm -f /tmp/verify-phase4.mjs
unset STUDENT_PASSWORD BASE_URL STUDENT_EMAIL APP_DOMAIN
```

`down -v` deletes containers, networks, and all named volumes (application
and Judge0 databases, submissions, progress); `--rmi local` removes locally
built images. **Never run this destructive cleanup on a production host** or
before evidence is copied to its approved evidence location. If this was a
staging host to be retained, document the cleanup decision instead of running
destructive commands; remove `/tmp` helper files and secrets from the shell.

---

## 11. Verification result record (fill on native Linux host)

Enter one of **PASS**, **FAIL**, **BLOCKED**, or **NOT RUN** for every row.
Initial native Linux status for all rows is **NOT RUN**. Include evidence
file references and exact notes; a row with any missing required evidence
cannot be marked PASS.

| ID | Gate | Expected PASS condition | Status | Evidence / notes |
| --- | --- | --- | --- | --- |
| NL-01 | Native Linux Docker Engine host and toolchain preflight | Native Linux kernel (not WSL2/Docker Desktop), Engine 24+, Compose v2.24.4+, resources/disk/ports/tools ready; isolate cgroup/namespace support confirmed | NOT RUN | |
| NL-02 | Environment and Compose config validation | Required secrets/APP_DOMAIN/HTTPS NEXTAUTH_URL set; `.env` mode 600; base + prod `config -q` exit 0; services lists correct; no secrets printed | NOT RUN | |
| NL-03 | Clean image build and image hygiene | `docker compose build --pull` exits 0; `web` uid 1001(nextjs), `worker` uid 1001(worker); no `.env` in migrate/web/worker images | NOT RUN | |
| NL-04 | Base stack startup, health checks, migrations | All infra/web/worker/judge0-server healthy; judge0-worker running; migrate exits 0 with 7 migrations; prisma migrate status 7 up to date; seed complete | NOT RUN | |
| NL-05 | Base stack health/API and worker health | `/api/v1/health` 200 database/redis up; anonymous dashboard 401; /login 200; worker loopback /health 200 | NOT RUN | |
| NL-06 | Base stack port exposure and network isolation | Only web publishes loopback 127.0.0.1:3000; Judge0 not host-reachable; `judge0` internal=true, `app` internal=false; worker resolves all, web blocked from Judge0, Judge0 blocked from app hosts | NOT RUN | |
| NL-07 | Judge0 startup secret suppression | 0 secret-dump markers in judge0-server/judge0-worker logs; `/api/environment` present; no secret values in evidence | NOT RUN | |
| NL-08 | Judge0 auth, version, config, languages | Unauth `/version` 401; auth 200 `1.13.1`; config_info exact bounds; language IDs 71/50/54/62/63 present | NOT RUN | |
| NL-09 | Judge0 `/workers` availability | `/workers` non-empty with at least one queue `available > 0` (expect 2 with default worker count); **prior WSL2 run FAILED available=0** | NOT RUN | |
| NL-10 | Judge0 `enable_network=true` rejection | HTTP 422 with `enabling network is not allowed` | NOT RUN | |
| NL-11 | Redis auth and privilege boundary | Judge0 Redis NOAUTH without password / PONG with password; app Redis PONG; Judge0 privileged=true; web/worker privileged=false; no docker.sock mount | NOT RUN | |
| NL-12 | Python real Run | Real Judge0 Python 71 through app: `ACCEPTED`, `stdout "15\n"`, run-only, 1/1 visible test | NOT RUN | |
| NL-13 | C real Run | Real Judge0 C 50 through app: `ACCEPTED`, `stdout "15\n"`, run-only, 1/1 visible test | NOT RUN | |
| NL-14 | C++ real Run | Real Judge0 C++ 54 through app: `ACCEPTED`, `stdout "15\n"`, run-only, 1/1 visible test | NOT RUN | |
| NL-15 | Java real Run | Real Judge0 Java 62 through app: `ACCEPTED`, `stdout "15\n"`, run-only, 1/1 visible test | NOT RUN | |
| NL-16 | JavaScript real Run | Real Judge0 JavaScript 63 through app: `ACCEPTED`, `stdout "15\n"`, run-only, 1/1 visible test | NOT RUN | |
| NL-17 | Graded Submit, hidden redaction, progress | Python Submit `ACCEPTED` 2/2; hidden result has no stdout/stderr/testCaseId; top-level stdout/stderr/customInput null; workspace hiddenTestCount 1, no hidden content, progress SOLVED | NOT RUN | |
| NL-18 | Hidden-test DB/log protection | Seed has 2 sum-of-digits tests (one hidden); hidden SubmissionResult rows have no stdout/stderr; logs contain no hidden input/output or source snippet | NOT RUN | |
| NL-19 | Sandbox resource limits and in-sandbox network block | `limits` mode: compile error, runtime error, TLE near 2s, network-blocked output, memory failure not ACCEPTED, output truncated correctly | NOT RUN | |
| NL-20 | Validation and rate limit | `validation` matches 403/415/422 codes; `rate` 10×201 then 11th 429 RATE_LIMITED with numeric Retry-After | NOT RUN | |
| NL-21 | Queue recovery A (worker stop/start) | Pending job persists; restarts and completes ACCEPTED 1/1; graceful shutdown/start logs present | NOT RUN | |
| NL-22 | Queue recovery B (Judge0 outage/recovery) | Retries logged, terminal SYSTEM_ERROR, new submission ACCEPTED 1/1 after Judge0 restart | NOT RUN | |
| NL-23 | Queue recovery C (stale RUNNING sweep) | Stale row reaped to SYSTEM_ERROR with cleared outputs/passedTests 0/completedAt; defaults restored | NOT RUN | |
| NL-24 | Production overlay ports/env and Caddy HTTPS | `web` no host port; only Caddy publishes 80/443; web/worker HTTPS NEXTAUTH_URL and ALLOW_INSECURE_LOCAL_HTTP=false; HTTPS health 200; HTTP 308 redirect; HSTS, API CSP, no Server | NOT RUN | |
| NL-25 | Public DNS/ACME certificate issuance | Real `APP_DOMAIN` cert issued via ACME; `curl` succeeds without `-k`; openssl verify return 0; Caddy logs issuance; otherwise BLOCKED | NOT RUN | |
| NL-26 | Nonce CSP, secure cookies, login via Caddy | Per-request nonce CSP strict-dynamic/no unsafe-eval; cookies Secure/HttpOnly/SameSite=Lax/Path=/; login session matches expected role | NOT RUN | |
| NL-27 | Proxy-header overwrite and HTTP NEXTAUTH_URL rejection | Spoofed IP absent from rate-limit keys, real key present; production rejects HTTP NEXTAUTH_URL at runtime | NOT RUN | |
| NL-28 | Docker-mode backup/restore/retention | Backup validated + SHA-256 OK; fresh restore counts match source, index/migrations/hidden tests present; `--clean` passes; retention removes synthetic 2020 pair | NOT RUN | |
| NL-29 | Native Linux host regression rerun | Lint 0 warnings, typecheck, unit 26/240, integration 30/134 0 skipped, E2E 26, build, smoke 43, Prisma/audit 0, load/queue checks recorded on native Linux host | NOT RUN | |
| NL-30 | Evidence sanitation and cleanup | Evidence stored outside repo, secrets redacted, review complete; disposable acceptance stack cleaned up (or retained with documented decision) | NOT RUN | |

### 11.1 Sign-off rules

- **Final result for Phase 7 remains INCOMPLETE / not production-ready** unless
  every required gate above is **PASS** (or an explicit owner decision
  documents an accepted BLOCKED gate; absent that, BLOCKED prevents sign-off).
- Any **FAIL** blocks Phase 7 sign-off. Fix the cause, re-run the affected
  checks plus any dependent gates, and preserve the failure record; do not
  erase history or convert FAIL to PASS without new evidence.
- A **BLOCKED** native Linux, Judge0 Isolate, `/workers`, public ACME, or
  Docker-mode restore gate is not a passing gate. Do not claim production
  readiness while it remains blocked.
- Do not modify application code, security controls, Compose configuration, or
  tests just to make a check pass. If a defect is found, report it with
  sanitized evidence and obtain approval before changing code/configuration.
- Update the verification record in
  [`docs/docker-verification.md`](docker-verification.md) (section 12.5/12.7),
  [`docs/production-operations.md`](production-operations.md),
  [`docs/security.md`](security.md), and `README.md` only after the results
  and evidence exist; preserve historical Docker Desktop/WSL2 evidence as
  non-native partial records.
