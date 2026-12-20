# College Code Hub

A lab-centric coding and laboratory management platform for colleges, built with Next.js App Router, TypeScript, PostgreSQL, Prisma, Redis, Auth.js, and Argon2id.

**Current status:** Phase 1 (Foundation, Database, Authentication, RBAC, Layouts), Phase 2 (Super Admin Organization and Lab Management), and Phase 3 (Teacher Dashboard, Assignments, and Question Authoring) are complete and verified. Phase 4 has not started and requires explicit approval. See [`docs/roadmap.md`](docs/roadmap.md) for the phase plan.

## Phase 1 overview

- **Identity & sessions:** Auth.js v4 Credentials provider with JWT sessions (8-hour default), Argon2id password hashing, database-backed `sessionVersion` validation on every server request/API call, and forced password change after an admin reset.
- **Brute-force protection:** per-IP and per-email login rate limits (Redis-backed with in-memory fallback), temporary account lockout after five failed attempts, and password-change/reset rate limits.
- **RBAC:** separate Super Admin, Teacher, and Student shells with role-scoped navigation. Next.js `src/proxy.ts` performs optimistic routing/API guards; layouts and API handlers re-validate against PostgreSQL.
- **Passwords:** self-service password change, and a Super Admin-only password reset endpoint/UI that returns a one-time temporary password, revokes existing sessions, clears lockouts, and writes an audit entry.
- **Database:** Prisma schema, initial migration, and PostgreSQL constraints for one active teacher per lab, one active lab per teacher, one active academic session, case-insensitive email uniqueness, and range/sanity checks.
- **Live dashboards:** every statistic and list is queried from PostgreSQL; empty states are shown when no records exist.
- **Operations:** `/api/v1/health` readiness endpoint, structured JSON logging, request IDs, consistent API envelopes/errors, same-origin and JSON content-type checks on mutating APIs, and audit logging.
- **Quality:** unit tests, integration tests against PostgreSQL/Redis, an end-to-end HTTP smoke test, CI, and Docker Compose/Dockerfile configuration.

## Phase 2 overview

- **Academic setup:** database-backed CRUD for departments, academic sessions (single active session), semesters, batches, and courses with safe in-use deletion checks.
- **Student and teacher management:** create, edit, activate/deactivate, search, filter, assign department/semester/batch, generated unique IDs, temporary-password onboarding, and profile pages.
- **Lab management:** create/edit/archive labs with draft and active states, one primary teacher assignment enforced by transactions and partial unique indexes, batch assignment and enrollment management, weekly schedules with overlap prevention, and archived labs kept read-only.
- **Announcements and settings:** targeted announcements (all, role, department, lab) with priority and publish/expiry windows; system settings for college name, IANA timezone, and active academic session.
- **Analytics and exports:** live counts for accounts, academics, labs, enrollments, announcements, department summaries, and lab utilization; CSV exports for students, teachers, and labs with spreadsheet formula-injection neutralization. Submission analytics is explicitly marked unavailable until Phase 4.
- **Audit and security:** every `/admin/*` page and `/api/v1/admin/*` endpoint requires server-side `SUPER_ADMIN` authorization; mutations enforce same-origin and JSON checks and write audit entries; a read-only audit log page supports search, filters, pagination, and metadata inspection.

## Phase 3 overview

- **Teacher workspace:** live dashboard with the assigned lab, active students, published/open assignments, question-bank counts, and upcoming deadlines; read-only lab overview, student roster with filters, student detail, and a submissions readiness page that explicitly marks submission review and grading unavailable until Phases 4–5.
- **Assignment management:** create/edit draft assignments with start/deadline, instructions, late policy, and batch targeting; add, update, remove, and reorder questions; publish (validating questions, future deadline, starter templates, visible/hidden tests, and limits), unpublish/archive, and delete drafts. Published/archived assignments, published or archived problems, and problems used in published assignments are locked for teachers.
- **Question Bank:** lab-scoped coding problems with title, description, input/output format, constraints, Easy/Medium/Hard difficulty, starter templates for Python/C/C++/Java/JavaScript, visible and hidden test cases, ordering, and execution time/memory limits. Problem status transitions enforce readiness, and problems attached to active (draft or published) assignments cannot be archived or deleted by teachers.
- **Scoping and security:** teacher lab ownership is always resolved from the active `TeacherLabAssignment` (never client-supplied `labId`); cross-lab resources return 404 and missing active labs return 403 `NO_ACTIVE_LAB`; mutations enforce same-origin and JSON checks, Zod validation, and audit logging.
- **Super Admin oversight:** admin assignment and problem-bank pages with live lists, details, and override support. Locked-content overrides require a recorded reason and write audit entries (`ASSIGNMENT_OVERRIDE_UPDATED`, `PROBLEM_OVERRIDE_UPDATED`, and question/test-case override actions); teacher attempts to use overrides are rejected.
- **Student assignment API:** `/api/v1/student/assignments` lists only published assignments in labs with active enrollment and matching batch targeting; detail responses filter hidden test cases at query time and expose only a hidden-test count. Draft or untargeted assignments return 404. The full coding workspace remains Phase 4.

## Tech stack

| Area | Choice |
|---|---|
| Runtime / package manager | Node.js 24 (`.nvmrc`), npm with committed `package-lock.json` |
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript 5.9 strict |
| UI | Tailwind CSS 4, shadcn-style primitives, Radix UI, Lucide, next-themes, sonner |
| Data | PostgreSQL 17, Prisma 6 |
| Auth | Auth.js (`next-auth` v4) Credentials + JWT, `@node-rs/argon2` (Argon2id) |
| Cache / limits | Redis (`ioredis`); Redis 7 recommended for Docker and future BullMQ phases |
| Validation | Zod 4, react-hook-form |

## Prerequisites

- Node.js 24 and npm (versions pinned by `.nvmrc` and `package-lock.json`)
- Docker Desktop/Engine (recommended for PostgreSQL and Redis), **or** a local PostgreSQL 17 server and Redis server

## Quick start (Docker development services + host Next.js)

1. Create the environment file and replace secrets:

   ```bash
   cp .env.example .env
   # PowerShell: Copy-Item .env.example .env
   ```

   Edit `.env` and set at least `NEXTAUTH_SECRET` (32+ characters), `SEED_ADMIN_PASSWORD`, and `SEED_DEMO_PASSWORD`. Generate a secret with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   The default `DATABASE_URL`, `TEST_DATABASE_URL`, and `REDIS_URL` in `.env.example` match `docker-compose.dev.yml` (localhost:5432 and localhost:6379).

2. Start PostgreSQL and Redis:

   ```bash
   docker compose -f docker-compose.dev.yml up -d
   ```

   The PostgreSQL init script creates both the development database (`college_code_hub`) and the dedicated test database (`college_code_hub_test`) on first volume initialization.

3. Install dependencies and prepare the database:

   ```bash
   npm ci
   npx prisma generate
   npm run db:migrate:deploy
   npm run db:seed
   ```

4. Start the development server:

   ```bash
   npm run dev
   ```

   Open <http://localhost:3000>.

### Alternative without Docker (embedded PostgreSQL fallback)

On machines without Docker, `scripts/local-db.ts` can start an embedded PostgreSQL 17 cluster on port 5433 and create both databases:

```bash
npm run db:local:start   # keep running; press Ctrl+C to stop
npm run db:local:stop    # stops the local cluster
```

Point `DATABASE_URL` and `TEST_DATABASE_URL` in `.env` at `127.0.0.1:5433` (instead of 5432), then run the same generate/migrate/seed commands. Redis must still be running and reachable via `REDIS_URL`; on Windows, a local Redis server or portable Redis build can be used during development. Use Redis 7 when possible — the future BullMQ phases require it.

## Seeded development accounts

`npm run db:seed` never prints passwords. It creates or updates:

| Role | Email | Password source |
|---|---|---|
| Super Admin | `SEED_ADMIN_EMAIL` (default `admin@collegecodehub.local`) | `SEED_ADMIN_PASSWORD` |
| Teacher | `teacher@collegecodehub.local` | `SEED_DEMO_PASSWORD` |
| Student | `student@collegecodehub.local` | `SEED_DEMO_PASSWORD` |

The seed also creates Phase 2 and Phase 3 demo data: CSE and ECE departments, 8 semesters, the active `2026-2027` and inactive `2025-2026` academic sessions, CSE and ECE batches and courses, the active lab `LAB-PROG-1` assigned to the demo teacher, a draft `LAB-NET-1` lab, a lab batch, an active student enrollment, a weekly lab schedule, a global announcement, Phase 3 coding content (published problem `Sum of Digits` with a Python starter template and visible/hidden tests, draft problem `Reverse a String`, and published whole-lab assignment `Loops and Number Basics` due 2027-01-15), and minimal system settings. It is idempotent and preserves existing account passwords when re-run. It refuses to run with `NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=true` is set explicitly.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string used by the app and Prisma CLI |
| `TEST_DATABASE_URL` | Integration tests | Dedicated test database; its name must contain `test` |
| `REDIS_URL` | Yes | Redis connection string |
| `NEXTAUTH_URL` | Yes | Public application URL, e.g. `http://localhost:3000` |
| `NEXTAUTH_SECRET` | Yes | At least 32 characters; generate a random value |
| `SESSION_MAX_AGE_SECONDS` | No | JWT session lifetime, default `28800` (8 hours; min 300, max 604800) |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, or `error` (default `info`) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_NAME` | Seed | Super Admin identity created by the seed |
| `SEED_ADMIN_PASSWORD` / `SEED_DEMO_PASSWORD` | Seed | Must satisfy the password policy (12+ chars, upper, lower, number, symbol) |
| `ALLOW_PRODUCTION_SEED` | Production seed only | Must be `"true"` to allow the development seed with `NODE_ENV=production` |
| `LOCAL_DB_PORT` | No | Port for the embedded PostgreSQL fallback (default `5433`) |
| `SMOKE_BASE_URL` | Smoke test only | Overrides the server URL used by `npm run smoke` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose | Database credentials for Compose services; URL-encode reserved characters in the password |
| `POSTGRES_PORT` / `REDIS_PORT` | Compose dev | Host port mappings in `docker-compose.dev.yml` |
| `APP_PORT` | Compose | Host port for the web container in `docker-compose.yml` (default `3000`) |

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start Next.js development server |
| `npm run build` | Production build (standard output; Docker builds set `NEXT_OUTPUT=standalone`) |
| `npm run start` | Start the production server (`next start`) |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:unit` | Pure unit tests (no database/Redis required) |
| `npm run test:integration` | Database/service integration tests against `TEST_DATABASE_URL` |
| `npm run test` | Unit tests followed by integration tests |
| `npm run smoke` | HTTP smoke test against a running, seeded server |
| `npm run verify` | Lint, typecheck, tests, and production build |
| `npm run db:generate` | Regenerate Prisma Client |
| `npm run db:migrate` | Create/apply a development migration (`prisma migrate dev`) |
| `npm run db:migrate:deploy` | Apply committed migrations (deploy/CI/local setup) |
| `npm run db:seed` | Run the idempotent development seed |
| `npm run db:studio` | Open Prisma Studio |
| `npm run db:local:start` / `db:local:stop` | Start/stop the embedded PostgreSQL fallback on port 5433 |

## Testing

- **Unit tests** (`tests/unit`): Argon2id hashing/verification/rehash detection, validation schemas (including Phase 2 admin payloads and query filters and Phase 3 teaching/assignment/problem payloads), role/callback/redirect rules, session validity logic, rate limiter stores (including Lua script parsing and fallback), API errors/CSRF/content-type/request-body helpers, admin and teacher route auth/CSRF wrappers, Phase 3 scope/readiness/lock/override helpers, query parsing, CSV escaping/formula neutralization, and formatting helpers.
- **Integration tests** (`tests/integration`): database constraints (partial unique indexes, checks, lower-email uniqueness), credential authentication/lockout/rate limiting/rehash/audit, password change and admin reset with `sessionVersion` invalidation, Phase 2 admin reference data, student/teacher management, lab lifecycle and one-teacher/one-lab enforcement, enrollments/schedules, announcements/settings/audit logs/analytics/CSV exports, Phase 3 problem and assignment lifecycle, publish readiness, teacher lock and override guards, audited super-admin overrides, test-case/question reordering, teacher workspace/roster/student detail, student assignment targeting and hidden-test filtering, route-level API authorization/CSRF/JSON checks, dashboard queries, idempotent seeding, and live Redis rate limiting. Tests run sequentially, apply migrations to the test database, truncate application tables between tests, and refuse to run unless the database name contains `test`. The live Redis suite skips itself if Redis is unreachable.
- **Smoke test** (`scripts/smoke-test.ts`): run `npm run build && npm run start` in one terminal, then `npm run smoke` in another (or set `SMOKE_BASE_URL` if the server is elsewhere). It verifies health, public/protected redirects, login/logout for all roles, cross-role page/API denials (including teacher/student denials from admin management APIs), Phase 2 admin pages and live data, analytics, CSV exports, Phase 3 admin and teacher pages, live teacher assignment/problem APIs, problem and assignment creation/publish, teacher lock and override guards, audited super-admin overrides, student assignment visibility with hidden-test filtering, CSRF/content-type enforcement, audited department create/update/delete, admin reset, forced password change, session invalidation, and CSRF cookie handling with a cookie jar. It creates and removes one throwaway student account, one throwaway department, and throwaway Phase 3 assignments/problems (including their audit entries) and requires the seeded admin and demo credentials in `.env`.

## Docker

### Development services

```bash
docker compose -f docker-compose.dev.yml up -d
docker compose -f docker-compose.dev.yml logs -f postgres
docker compose -f docker-compose.dev.yml down        # add -v to delete data volumes
```

### Application stack

`docker-compose.yml` builds the web image from `docker/web.Dockerfile` and runs `postgres`, `redis`, a one-shot `migrate` service (`prisma migrate deploy`), and `web`.

```bash
cp .env.example .env   # set NEXTAUTH_SECRET and other values
docker compose up -d --build
docker compose ps
docker compose logs -f web
```

Optional demo seed inside the Compose network (development bootstrap only):

```bash
docker compose run --rm -e NODE_ENV=development migrate npm run db:seed
```

The `migrate` service uses the builder image (with Prisma CLI and seed tooling); `web` runs the minimal Next.js standalone output as a non-root user. PostgreSQL and Redis are not published to the host in `docker-compose.yml`; the web app is published on `APP_PORT` (default 3000). The web container health check calls `/api/v1/health`.

> Note: Docker execution could not be performed in the local development environment used to build Phases 1–3 because Docker Desktop/WSL was unavailable. Compose files and the Dockerfile were YAML-validated, and the standalone output was packaged and smoke-tested outside the repo, but the Docker image build and Compose stack (including the Phase 2 and Phase 3 migrations) still need to be run once on a Docker-capable host.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with PostgreSQL 17 and Redis 7 service containers. It runs `npm ci`, Prisma validate/generate, `prisma migrate deploy` + seed, lint, typecheck, unit and integration tests, production build, and finally resets/reseeds the test database and runs the smoke test against the production server.

## Security notes

- Passwords are hashed with Argon2id (memory 19 MiB, time cost 2, parallelism 1); weaker stored hashes are transparently rehashed after a successful login.
- JWT claims are never trusted alone: server components and route handlers reload the user and verify status, role, soft-delete state, and `sessionVersion` from PostgreSQL.
- Mutating custom APIs require `Origin`/`Referer` same-origin validation and `Content-Type: application/json`. Auth.js endpoints retain their built-in CSRF token protection.
- Login responses are generic; lockout, rate-limit, rehash, and authentication events are recorded in `AuditLog` without secrets.
- Teacher resources are always scoped through the active `TeacherLabAssignment`, not client-provided lab IDs; student assignment responses filter hidden test cases at the query level and expose only a hidden-test count.
- `NEXTAUTH_SECRET`, database credentials, seed passwords, and session cookies are excluded from Git via `.gitignore` and from Docker build context via `.dockerignore`.

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — approved architecture and RBAC/deployment decisions
- [`docs/database.md`](docs/database.md) — schema design and implementation status through Phase 3
- [`docs/roadmap.md`](docs/roadmap.md) — phase plan; Phase 1–3 verification summaries and Phase 4 gate
