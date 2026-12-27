# Phase 7 Security Hardening and Audit

This document records the security controls implemented and verified during Phase 7, the evidence produced on 2026-12-25 and 2026-12-26, and the findings that remain unresolved. It does **not** declare Phase 7 complete: Docker runtime verification was performed on Docker Desktop/WSL2 (Linux containers) rather than a native Linux Docker Engine host, real Judge0 CE Isolate execution remains blocked on WSL2, and native Linux production verification is still required. The dependency audit findings were resolved on 2026-12-26 (see sections 11–12).

## 1. Status summary

| Area | Status | Evidence |
| --- | --- | --- |
| CSP, security headers, API CSP | Implemented and verified locally | Unit tests in `tests/unit/security-hardening.test.ts`; E2E `tests/e2e/security.spec.ts`; header helper `src/lib/security/headers.ts`, `next.config.ts`, `src/proxy.ts`; production TLS overlay response headers checked at runtime through Caddy on Docker Desktop/WSL2 (2026-12-26) |
| Production environment validation and secure cookies | Implemented and verified locally + HTTPS runtime check on Docker Desktop/WSL2 | `src/env.ts`, `src/server/auth/auth-options.ts`; 12 validation/cookie unit tests; production smoke/E2E over loopback; `__Host-`/`__Secure-` Secure HttpOnly SameSite=Lax cookies and nonce CSP verified through Caddy HTTPS on 2026-12-26 |
| IDOR, RBAC, resource-scoping matrix | Verified against local PostgreSQL/Redis | `tests/integration/security-audit.test.ts` (5 tests), existing integration/unit suites, E2E RBAC tests |
| Hidden-test leakage protection | Verified at query/DTO/worker layers and local integration/E2E | `security-audit.test.ts`, existing submission tests, E2E student flow; real Judge0 runtime proof still blocked on WSL2 |
| CSRF, content-type, XSS, link validation | Verified locally | `security-audit.test.ts`, static wrapper/sink scans, E2E mutating-endpoint checks |
| Rate limits, lockout, proxy header spoofing | Verified locally + Caddy runtime check on Docker Desktop/WSL2 | `security-audit.test.ts`, unit tests; Caddy forwarding-header overwrite verified at runtime (spoofed `X-Real-IP`/`X-Forwarded-For` ignored, rate-limit key used the actual peer address) |
| Dependency audit | **Resolved — 0 vulnerabilities** (2026-12-26) | `npm audit` reports 0 info/low/moderate/high/critical after root overrides `dompurify@3.5.2`, `deepmerge-ts@8.0.3`, `effect@3.22.6`; Prisma validate/generate/migrate status/migrate deploy and full suites/images re-verified; see section 12 |
| Docker/Compose/Judge0 runtime isolation | **Partially verified at runtime on Docker Desktop/WSL2; native Linux + Judge0 Isolate BLOCKED** | Clean image build, base stack healthchecks, production Caddy HTTPS overlay, network/privilege isolation, Judge0 auth/config/Redis auth, 0 secret matches in Judge0 logs, Docker-mode smoke (43 checks), and Docker-mode backup/restore passed on Docker Desktop/WSL2 (2026-12-26). Real Judge0 CE Isolate execution remains blocked on WSL2 (`13 Internal Error`, missing `/box/<source>`, cgroup v1 memory creation failure); native Linux Docker Engine verification is still required. See `docker-verification.md` |

On 2026-12-26, `npm audit` reports **0 vulnerabilities** (0 critical/high/moderate/low/info) after the dependency overrides. No known critical or high findings remain from the dependency audit or automated tests. The dependency-audit portion of the security checklist is met, with the residual override-compatibility risk documented in section 12. Do not represent the platform as fully production-verified until the native Linux Docker/Compose and real Judge0 CE sandbox/five-language/resource-limit verification items in section 13 are complete.

## 2. Security architecture and trust boundaries

- **Web/API process:** Next.js App Router with Auth.js v4 JWT sessions. Every server component and route handler re-validates the user against PostgreSQL (`status`, role, soft-delete, `sessionVersion`); `src/proxy.ts` is an optimistic route guard only, not the security boundary.
- **Worker:** separate BullMQ process; consumes jobs containing only submission IDs, runs grading/recalculation and maintenance jobs, and is the only service that can reach Judge0 over the internal `judge0` network. It exposes only a loopback liveness endpoint.
- **Data tier:** PostgreSQL is the source of truth for all dashboard statistics, grades, leaderboards, audit records, and hidden tests. Redis holds rate-limit counters, cache entries, and the BullMQ queue; cached leaderboard views are invalidated/dirty-marked and PostgreSQL remains authoritative.
- **Execution tier:** Judge0 CE 1.13.1 and its dedicated database/Redis run on an internal-only bridge network in privileged containers. The web process never executes student code and cannot resolve Judge0 services. The worker calls Judge0 with `X-Auth-Token`; network access is disabled in Judge0 configuration.
- **HTTP ingress (production):** Caddy terminates TLS on 80/443 and is the only published service in `docker-compose.prod.yml`. `web` publishes no host ports in the production overlay; in the base stack it binds loopback only (`127.0.0.1:${APP_PORT:-3000}`). Caddy overwrites `X-Real-IP` with `{remote_host}` and `X-Forwarded-Proto` with `{scheme}`, so clients cannot spoof the IP used for rate-limit/audit keys. This exposure and header-overwrite behavior was runtime-verified on Docker Desktop/WSL2 (2026-12-26); native Linux host verification remains pending.

## 3. Security headers and Content Security Policy

Implemented in `src/lib/security/headers.ts` and applied both statically via `next.config.ts` and per request in `src/proxy.ts`:

- `Content-Security-Policy` for documents uses a **per-request nonce** generated in the proxy and `'strict-dynamic'` for scripts:
  - `script-src 'self' 'nonce-<random>' 'strict-dynamic'` (development additionally adds `'unsafe-eval'`; HTTPS origins add `upgrade-insecure-requests`)
  - `style-src 'self' 'unsafe-inline'` — required for React/Recharts inline style attributes; documented residual weaker directive
  - `img-src 'self' data: blob:`, `font-src 'self' data:`, `connect-src 'self'` (`ws:`/`wss:` in development), `worker-src 'self' blob:` (Monaco), `manifest-src 'self'`, `media-src 'self'`
  - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `frame-src 'none'`
  - No third-party script/style/connect origins are allowed.
- API responses use a strict static CSP: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`.
- Static headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-DNS-Prefetch-Control: off`, and `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- Private API responses use `Cache-Control: private, no-store, max-age=0`; API errors include a request ID and do not expose stack traces or database details.
- Caddy also adds HSTS and removes the `Server` header.

Verified by `tests/e2e/security.spec.ts` (unique per-request nonce, nonced framework scripts, header presence, API CSP, no stack-trace/secrets in unauthorized responses) and unit tests in `security-hardening.test.ts`.

## 4. Sessions, passwords, and authentication

- Passwords are hashed with Argon2id (`@node-rs/argon2`, memory 19 MiB, time cost 2, parallelism 1); weaker stored hashes are rehashed after successful login.
- Sessions use Auth.js JWT cookies with `HttpOnly` and `SameSite=Lax`; `sessionVersion` in PostgreSQL invalidates sessions after password reset/change, role/status changes, or account deactivation.
- Teacher multi-lab selection uses the `cch_teacher_lab` cookie (`HttpOnly`, `SameSite=Lax`, `Path=/`, 30-day max age, `Secure` derived from the HTTPS `NEXTAUTH_URL` via the shared cookie policy). It is set only through the teacher-authenticated, same-origin `/api/v1/teacher/lab-context` endpoint after validating an active assignment, is treated only as a selection hint validated against active `TeacherLabAssignment` rows on every request, and never grants cross-lab access.
- `src/server/auth/auth-options.ts` derives secure-cookie usage from the HTTPS scheme (`NEXTAUTH_URL` / request protocol) so production HTTPS sessions are `Secure` while loopback local verification over HTTP still works. Production validation rejects non-HTTPS `NEXTAUTH_URL` except for the explicit loopback-only `ALLOW_INSECURE_LOCAL_HTTP` escape hatch.
- Login responses are generic to prevent account enumeration; login rate limits (20 per IP and 10 per email per 5 minutes) and a 15-minute lockout after 5 failed attempts are Redis-backed with in-memory fallback. Password-change/reset actions are rate-limited and audited.
- E2E `security.spec.ts` verifies session and CSRF cookies are `HttpOnly`, `SameSite=Lax`, and rooted at `/`. Runtime verification through Caddy HTTPS on Docker Desktop/WSL2 (2026-12-26) additionally confirmed Auth.js issued `__Host-next-auth.csrf-token` and `__Secure-next-auth.session-token`/`callback-url` cookies with `Secure`, `HttpOnly`, `SameSite=Lax`, and `Path=/`.

## 5. Production environment validation

`src/env.ts` validates all server configuration with Zod. For `NODE_ENV=production` it additionally enforces:

- `NEXTAUTH_URL` must use `https:` (unless `ALLOW_INSECURE_LOCAL_HTTP=true` **and** the host is `localhost`, `127.0.0.1`, or `::1`).
- `NEXTAUTH_SECRET` must be at least 32 characters and must not match placeholder patterns (`replace-with`, `change-me`, `your-secret`, `placeholder`, `example-secret`, `development-secret`, etc.) or contain fewer than 8 unique characters.
- `JUDGE0_AUTH_TOKEN` is required and must be a strong non-placeholder value.
- `DATABASE_URL` must contain a non-placeholder password of at least 12 characters, except when the loopback-only local escape hatch is active and the URL host is loopback.
- `SESSION_MAX_AGE_SECONDS`, Judge0 timing/limits, queue names/prefixes, concurrency, rate-limit windows, worker health port, and all Phase 4–6 settings are bounded and validated; invalid configuration fails fast with field names only (never secret values).
- `docker-compose.prod.yml` forces `ALLOW_INSECURE_LOCAL_HTTP="false"` for `web` and `worker` and requires an HTTPS `NEXTAUTH_URL`. `docker-compose.yml` requires `POSTGRES_PASSWORD` with no default.
- All production-required secrets, including `JUDGE0_AUTH_TOKEN`, are passed to both `web` and `worker` in `docker-compose.yml`. The initial runtime check on 2026-12-26 caught that `web` was missing `JUDGE0_AUTH_TOKEN` (causing production env validation to fail and `/api/v1/health` to return 503); `web` now receives the token and production health/login flows were re-verified.

Unit tests cover valid hardened config, HTTP rejection, loopback-flag scoping, placeholder/weak secret rejection, missing token rejection, default/placeholder DB password rejection, development/test relaxations, and secure-cookie derivation.

## 6. Authorization, IDOR, and hidden-test protection

- Role and resource scoping are enforced server-side in services and route handlers, not only in `src/proxy.ts`:
  - Super Admin routes/APIs require `SUPER_ADMIN`.
  - Teacher resources resolve the active `TeacherLabAssignment` from the authenticated user; client-supplied lab IDs are ignored and cross-lab resources return `404` on reads and mutations.
  - Student resources require ownership/enrollment; foreign or malformed submission/grade/notification IDs return `404`. Students only see targeted published assignments in actively enrolled labs.
  - Cross-role page access redirects; cross-role API access returns `403`.
- **Hidden tests:** student assignment/workspace queries filter `isHidden: false` and expose only a `hiddenTestCount`; student DTOs expose only order, verdict, time, and memory for hidden results. Hidden `SubmissionResult` rows store no stdout/stderr. Teacher submission/review DTOs strip hidden inputs/outputs and hidden result output, and top-level non-run-only stdout/stderr. Search, analytics, reports, and exports never select hidden tests. Admin/teacher problem authoring views are role-gated; hidden content is never included in student-facing responses.
- `tests/integration/security-audit.test.ts` verifies:
  1. Hidden-test sentinel input/expected output never appears in student-facing assignment/workspace/submission responses, and cross-student/cross-lab IDOR attempts return `404`.
  2. Role boundaries reject wrong-role access, and teacher cross-lab read/mutation attempts return `404`.
  3. Every mutating API wrapper enforces same-origin and JSON content-type checks (matrix across admin/teacher/student/shared route wrappers).
  4. Untrusted text is stored/returned as literal data (XSS payload remains inert), and unsafe external/protocol-relative notification links are rejected.
  5. Spoofed `X-Real-IP`/`X-Forwarded-For` values cannot bypass rate limits/lockout keys (`getClientIp` prefers `X-Real-IP`, else the last `X-Forwarded-For` entry).
- Existing integration tests add authentication/lockout/rehash/audit, teacher/student scoping, grading privacy, notification ownership, report scope, and live Redis rate-limit coverage.
- **Runtime caveat:** the local E2E student flow uses a mock Judge0 server (`scripts/mock-judge0.ts`) to exercise the real web/worker/Redis/BullMQ plumbing. A direct authenticated five-language probe against Judge0 CE on Docker Desktop/WSL2 (2026-12-26) returned HTTP 201 then status `13 Internal Error` with missing `/box/<source>` files because Isolate cannot set up its cgroup/box on WSL2 (cgroup v2 only; cgroup v1 memory mount denied). Real Judge0 CE hidden-result handling, sandbox isolation, resource limits, and network blocking therefore remain unverified until a native Linux Docker host is available; the mock Judge0 and Docker Desktop/WSL2 probes are not sandbox evidence.

## 7. CSRF, content type, and request hardening

- Auth.js endpoints use their built-in CSRF token protection.
- All custom mutating `/api/v1` handlers require:
  - same-origin `Origin` (or `Referer` origin fallback) matching the request/`NEXTAUTH_URL` origin; missing origin → `403 CSRF_ORIGIN_MISSING`, mismatch → `403 CSRF_ORIGIN_MISMATCH`;
  - `Content-Type: application/json` → otherwise `415 UNSUPPORTED_MEDIA_TYPE`;
  - Zod validation, role/ownership checks, body-size limits, and audit logging where applicable.
- Unit tests statically scan all mutating route modules to ensure they use the protected wrappers (`requireAdminRoute`, `requireTeacherRoute`, `requireStudentRoute`, `requireUserRoute` or equivalent same-origin/JSON guard) and never wrap a mutating export with the unprotected generic wrapper. `tests/e2e/security.spec.ts` confirms cross-origin and missing-origin requests are rejected and non-JSON bodies return `415`.

## 8. XSS and injection controls

- React escapes rendered text by default; the application does not render untrusted HTML. A unit test scans browser-facing source for unsafe HTML sinks and dynamic code execution (`dangerouslySetInnerHTML`, `eval`, `new Function`, etc.) and asserts none are present.
- The integration security audit stores an XSS payload in user-controlled text and verifies it is returned/stored as literal data; notification links are restricted to internal absolute paths (`/...`, not `//...`) by database check and service validation.
- CSV exports use a UTF-8 BOM and neutralize spreadsheet formula prefixes; PDFs are generated server-side by a dependency-free ASCII/Helvetica generator. Reports/exports never include hidden tests.
- Prisma parameterizes queries; raw SQL in analytics/leaderboard services uses parameterized `$queryRaw`/`Prisma.sql` fragments and reviewed static SQL. The added Phase 7 index migration is static DDL.
- CSP with per-request nonces and `strict-dynamic` provides defense in depth if an injection is ever introduced; `style-src 'unsafe-inline'` remains as noted in section 3.

## 9. Rate limiting, lockout, and proxy header trust

- Login: 20 attempts per IP and 10 per email per 5 minutes; 5 failed attempts trigger a temporary lockout (15 minutes) with audit logging.
- Run/Submit: per-user Redis-backed limits (default 10 Run / 5 Submit per 60 seconds) returning `429 RATE_LIMITED` with numeric `Retry-After`.
- Grading mutations and other sensitive actions have action-specific limits; password change/reset and exports are similarly bounded.
- `getClientIp()` in `src/server/api/request.ts` accepts `X-Real-IP` first (Caddy overwrites it with `{remote_host}`), else the **last** entry of `X-Forwarded-For` (the value appended by the nearest trusted proxy), never the client-controlled first entry. If neither exists it returns `"unknown"`.
- `docker/Caddyfile` explicitly overwrites `X-Real-IP` and `X-Forwarded-Proto`; the production runbook requires any replacement proxy to do the same.
- Tests cover spoofed headers in rate-limit/lockout checks and the hardening unit suite covers the IP-resolution behavior.

## 10. Secrets, logging, and data hygiene

- `.env` and secret files are excluded from Git (`.gitignore`) and Docker build context (`.dockerignore`); images contain no `.env` (verified in the earlier partial Docker run; see `docker-verification.md`).
- Secrets, database URLs, tokens, seed passwords, submission source code, and hidden test content are never written to logs, API error bodies, reports, or docs. Compose/verification instructions use `config -q` and avoid printing expanded URLs/secrets.
- Audit logs record actor, action, entity, relevant before/after metadata, IP/user agent, and timestamps for sensitive operations; adjustment reasons are internal-only and excluded from student DTOs.
- Worker health endpoint reports only liveness/queue metadata, not credentials or job data.
- **Judge0 startup secret-dump fix:** upstream Judge0 CE 1.13.1 `/api/scripts/server` and `/api/scripts/workers` run `export | sudo tee /api/environment`, which prints every container environment variable (including `AUTHN_TOKEN`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, and `SECRET_KEY_BASE`) to container logs on startup. Compose now mounts read-only patched copies [`docker/judge0-server.sh`](../docker/judge0-server.sh) and [`docker/judge0-worker.sh`](../docker/judge0-worker.sh) that keep `/api/environment` but suppress stdout (`> /dev/null`). Fresh container logs on the Docker Desktop/WSL2 verification run contained 0 `declare -x`/secret-value matches. Re-check this override after any Judge0 image update.

## 11. Test evidence (2026-12-25 and 2026-12-26)

| Check | Command | Result |
| --- | --- | --- |
| Lint | `npm run lint` | Pass, 0 warnings (post-override re-run 2026-12-26) |
| Typecheck | `npm run typecheck` | Pass (post-override re-run 2026-12-26) |
| Unit suite | `npm run test:unit` | 26 files / 240 tests passed (post-override re-run 2026-12-26; includes `security-hardening.test.ts` 15 tests and `worker-health.test.ts` 3 tests) |
| Integration suite | `$env:REDIS_URL="redis://127.0.0.1:6380"; $env:LIVE_BULLMQ_REDIS_URL="redis://127.0.0.1:6380/15"; npm run test:integration` | 30 files / 134 tests passed, 0 skipped (post-override re-run 2026-12-26; includes `security-audit.test.ts` 5 tests) |
| E2E suite | `$env:ALLOW_INSECURE_LOCAL_HTTP="true"; $env:E2E_REDIS_URL="redis://127.0.0.1:6380"; npm run test:e2e` | 26 tests passed (re-run 2026-12-26 after final dependency overrides); 3 auth setup, 4 security, 5 RBAC, 7 accessibility, 4 responsive desktop, 2 mobile, 1 full student-to-grade flow |
| Smoke test (local) | production server against seeded test DB + `DATABASE_URL=$TEST_DATABASE_URL npm run smoke` | 43 checks passed |
| Smoke test (Docker/Compose mode) | containerized smoke attached to Compose `web` network against seeded Compose PostgreSQL on Docker Desktop/WSL2 | 43 checks passed on 2026-12-26 |
| Security audit | `npm audit --json` | 0 info, 0 low, 0 moderate, 0 high, 0 critical, 0 total on 2026-12-26 (see section 12) |
| Prisma tooling | `npx prisma validate`, `npx prisma generate`, `npx prisma migrate status`, `npx prisma migrate deploy` | Valid; Prisma Client v6.19.3 generated; 7 migrations up to date; no pending migrations |
| Compose static validation | `docker compose [-f docker-compose.yml -f docker-compose.prod.yml] config -q` | Exit `0` with dummy env on 2026-12-25 and re-validated 2026-12-26 after Compose fixes |
| Docker runtime (Docker Desktop/WSL2, **not native Linux**) | Fresh `docker compose build` for `web`/`migrate`/`worker`; base stack and prod TLS overlay startup/health/isolation/proxy checks; details in `docker-verification.md` section 12.4 | Clean image build; base stack healthy incl. `web`, `worker`, `judge0-server` and `migrate` exit 0; production Caddy overlay served HTTPS with 308 redirect, HSTS, nonce CSP, Secure HttpOnly cookies, web not published, only Caddy on 80/443; spoofed proxy headers ignored; 0 secret matches in fresh Judge0 logs; Docker-mode smoke 43 checks |
| Judge0 live execution (Docker Desktop/WSL2) | Authenticated direct submissions for Python/C/C++/Java/JavaScript via Compose `worker` | **BLOCKED:** all five returned HTTP 201 then status `13 Internal Error` with missing `/box/script.py`, `/box/main.c`, `/box/main.cpp`, `/box/Main.java`, `/box/script.js`; worker logs show cgroup v1 `memory` creation failure on cgroup-v2-only WSL2 kernel. `/workers` returned `available: 0` despite two Resque workers running and consuming submissions |
| Restore drill (local PostgreSQL 18.7 WSL) | `scripts/backup-postgres.sh` / `scripts/restore-postgres.sh` | Passed 2026-12-25; counts matched source, `--clean` restore passed |
| Restore drill (Docker/Compose mode on Docker Desktop/WSL2) | `backup-postgres.sh --docker` / `restore-postgres.sh --docker` against Compose `postgres` | Passed 2026-12-26; see section 13 item 6 and `production-operations.md` section 6 |

**Final native-Linux acceptance attempt (2026-12-26):** the host remained Windows 11 + Docker Desktop/WSL2 (only local `npipe` Docker contexts; no remote native Linux Docker/SSH context), so native-Linux runtime security checks remain **BLOCKED / NOT TESTED** and no Docker Desktop/WSL2 evidence was treated as native Linux. Environment-independent security and regression checks were re-run and passed: lint (0 warnings), typecheck, unit 26 files / 240 tests (includes `security-hardening.test.ts` 15 tests), integration 30 files / 134 tests, 0 skipped (includes `security-audit.test.ts` 5 tests), E2E 26 tests, build, smoke 43 checks, local PostgreSQL 18.7 backup/restore drill (223,077-byte archive, SHA-256 OK, matching counts, `--clean`, retention pruning), Prisma validate/migrate status (7 migrations up to date), and `npm audit --json` 0 vulnerabilities. No security controls were weakened or changed.

## 12. Dependency audit resolution (2026-12-26)

On 2026-12-25, `npm audit` reported 4 high-severity advisories in the Prisma CLI dependency chain (`deepmerge-ts@7.1.5` and `effect@3.21.0` under `@prisma/config@6.19.3` → `prisma@6.19.3`) after resolving the earlier `dompurify` advisories. On 2026-12-26, root `overrides` were added in `package.json` and `package-lock.json` was regenerated with `npm install`:

| Override | Resolves | Post-change verification |
| --- | --- | --- |
| `dompurify: 3.5.2` | Earlier `dompurify <= 3.4.18` advisories via `monaco-editor@0.58.0` | Build, E2E workspace, unit/integration suites passed |
| `deepmerge-ts: 8.0.3` | `GHSA-ggr8-5vv4-36mx` (Prisma CLI config loading) | `prisma validate`/`generate`/`migrate status`/`migrate deploy`, build, tests, fresh Docker images/migrate container, Docker smoke passed |
| `effect: 3.22.6` | `GHSA-7589-6fvf-x4pw` (Prisma CLI schema/config parsing) | Same post-change verification set as above |

`npm audit --json` now reports `{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}`. `npx prisma validate` is valid, `npx prisma generate` generated Prisma Client v6.19.3, `npx prisma migrate status` reports 7 migrations up to date, and `npx prisma migrate deploy` reported no pending migrations. Post-override lint, typecheck, production build, unit tests (26 files / 240 tests), integration tests (30 files / 134 tests, 0 skipped), E2E tests (26), fresh Docker image builds, Compose startup, and Docker-mode smoke also passed.

**Residual compatibility risk:** these overrides intentionally force versions outside the direct dependency declarations of `@prisma/config@6.19.3` (`deepmerge-ts` is a new major 8.x; `effect` is 3.22.6 vs the pinned 3.21.0). The affected paths are Prisma CLI/build/migration tooling, and all Phase 7 tooling/tests/images were exercised successfully, but this is a compatibility override rather than an upstream-supported version matrix. Re-run the Prisma commands, audit, and full test suite whenever Prisma or these packages are upgraded, and prefer an upstream fixed Prisma release when available. `package.json`/`package-lock.json` are the source of truth.

## 13. Remaining security verification gaps and risks

1. **Native Linux Docker Engine production verification not run (high operational verification gap):** runtime verification on 2026-12-26 used Windows 11 + Docker Desktop (Linux containers, server 29.10.2, kernel `6.18.58.1-microsoft-standard-WSL2`, Compose v5.8.1), not a native Linux Docker Engine host. Base stack and production overlay behavior passed there (fresh images, health checks, network/privilege isolation, Caddy localhost HTTPS, secure cookies, header overwrite, Docker-mode smoke/backup-restore), but native Linux production sign-off and public-DNS/ACME TLS issuance remain unverified. A final acceptance attempt later on 2026-12-26 re-confirmed that only local Windows/Docker Desktop/WSL2 Docker contexts were available, so these gates remain blocked (see section 11).
2. **Judge0 CE sandbox/resource limits blocked on WSL2 (high operational verification gap):** direct authenticated submissions for all five languages returned HTTP 201 then status `13 Internal Error` with missing `/box/<source>` (Python `script.py`, C `main.c`, C++ `main.cpp`, Java `Main.java`, JavaScript `script.js`). Judge0 logs show `Failed to create control group /sys/fs/cgroup/memory/box-1/: No such file or directory`; the WSL2 kernel exposes cgroup v2 only and a container cgroup v1 mount was denied. `GET /workers` returned queue `1.13.1` with `available: 0` (and `[]` before a job was enqueued) even though two Resque worker processes were running and consumed submissions. Real five-language execution, network blocking, CPU/wall/memory/process/file-size limits, hidden-result redaction in a real execution, judge0 worker health reporting, and worker recovery against Judge0 remain unverified until a native Linux host is available. E2E and queue-load tests used `scripts/mock-judge0.ts`, which validates application/worker plumbing only and is **not** sandbox evidence.
3. **Dependency override compatibility risk** (section 12): no known vulnerabilities remain, but the forced `deepmerge-ts`/`effect` versions are outside `@prisma/config`'s declared ranges; re-validate on every Prisma/tooling upgrade.
4. **Residual control weaknesses:** `style-src 'unsafe-inline'` is required by current React/Recharts styling; Monaco is a third-party editor with its own accessibility/sanitization behavior (`dompurify` patched); application Redis is unauthenticated on the internal `app` Docker network by design (verified internal-only with no published host port, so Docker network isolation is part of its security boundary); base image tags (`postgres:17-alpine`, `redis:7-alpine`, `caddy:2-alpine`) should be pinned to digests for production reproducibility; the Judge0 startup-script overrides (`docker/judge0-server.sh`, `docker/judge0-worker.sh`) must be re-checked after any Judge0 image update; public DNS/ACME certificate issuance was not tested (TLS was verified with localhost's internal CA only); no load test was run through Caddy/TLS; Judge0 `/workers` availability reporting is unreliable on the tested runtime and should not be the sole liveness signal.
5. **No independent penetration test or manual security review** was performed in Phase 7; coverage is automated unit/integration/E2E/static checks plus code review. No claim of exhaustive vulnerability absence is made.
6. **Docker-mode backup/restore:** the Docker/Compose-mode drill passed on Docker Desktop/WSL2 on 2026-12-26 against the Compose `postgres` service (backup 116,039 bytes, SHA-256 OK, fresh restore counts `migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`, `Submission_submittedAt_id_idx` present, 7 migrations, 2 hidden tests, `--clean` restore and retention pruning passed, `prisma migrate status` up to date). Repeat on the native Linux production host before sign-off.
