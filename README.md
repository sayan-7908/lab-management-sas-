# College Code Hub

A lab-centric coding and laboratory management platform for colleges, built with Next.js App Router, TypeScript, PostgreSQL, Prisma, Redis, Auth.js, and Argon2id.

**Current status:** Phases 1–6 are implemented and verified locally (Phases 1–4 accepted, Phase 5 verified locally 2026-12-23, Phase 6 verified locally 2026-12-24). Phase 7 (Production Readiness: security hardening, performance, accessibility, deployment hardening, backups/restore) is implemented and verified locally plus partially at runtime on Windows 11 + Docker Desktop/WSL2 (Linux containers) on 2026-12-26, but **is not marked complete**: no native Linux Docker Engine host was available, so native Linux Docker/Compose production deployment, public-DNS/ACME TLS issuance, and real Judge0 CE sandbox/five-language/resource-limit/worker-recovery verification remain blocked. On Docker Desktop/WSL2, clean image builds, base/prod stack healthchecks, Caddy localhost HTTPS with secure cookies/header overwrite, Docker-mode smoke (43 checks), and a Docker-mode backup/restore drill passed; real Judge0 Isolate execution still failed all five languages (`13 Internal Error`, missing `/box/<source>`, WSL2 cgroup v1 unavailable) and Judge0 `/workers` reported `available: 0` despite running Resque workers. `npm audit` now reports **0 vulnerabilities** after verified root overrides (`dompurify@3.5.2`, `deepmerge-ts@8.0.3`, `effect@3.22.6`), with residual override-upgrade risk documented in [`docs/security.md`](docs/security.md). Runtime evidence, residual risks, and blocked acceptance criteria are recorded in [`docs/docker-verification.md`](docs/docker-verification.md), [`docs/security.md`](docs/security.md), and [`docs/roadmap.md`](docs/roadmap.md).

## Phase 1 overview

- **Identity & sessions:** Auth.js v4 Credentials provider with JWT sessions (8-hour default), Argon2id password hashing, database-backed `sessionVersion` validation on every server request/API call, and forced password change after an admin reset.
- **Brute-force protection:** per-IP and per-email login rate limits (Redis-backed with in-memory fallback), temporary account lockout after five failed attempts, and password-change/reset rate limits.
- **RBAC:** separate Super Admin, Teacher, and Student shells with role-scoped navigation. Next.js `src/proxy.ts` performs optimistic routing/API guards; layouts and API handlers re-validate against PostgreSQL.
- **Passwords:** self-service password change, and a Super Admin-only password reset endpoint/UI that returns a one-time temporary password, revokes existing sessions, clears lockouts, and writes an audit entry.
- **Database:** Prisma schema, initial migration, and PostgreSQL constraints for one active teacher per lab (a teacher may be responsible for multiple labs), one active academic session, case-insensitive email uniqueness, and range/sanity checks.
- **Live dashboards:** every statistic and list is queried from PostgreSQL; empty states are shown when no records exist.
- **Operations:** `/api/v1/health` readiness endpoint, structured JSON logging, request IDs, consistent API envelopes/errors, same-origin and JSON content-type checks on mutating APIs, and audit logging.
- **Quality:** unit tests, integration tests against PostgreSQL/Redis, an end-to-end HTTP smoke test, CI, and Docker Compose/Dockerfile configuration.

## Phase 2 overview

- **Academic setup:** database-backed CRUD for departments, academic sessions (single active session), semesters, batches, and courses with safe in-use deletion checks.
- **Student and teacher management:** create, edit, activate/deactivate, search, filter, assign department/semester/batch, generated unique IDs, temporary-password onboarding, and profile pages.
- **Lab management:** create/edit/archive labs with draft and active states, one responsible teacher per lab enforced by transactions and partial unique indexes (a teacher may cover multiple labs; the earlier one-lab-per-teacher limit was removed by migration `20261227000000_allow_multiple_labs_per_teacher`), batch assignment and enrollment management, weekly schedules with overlap prevention, and archived labs kept read-only.
- **Announcements and settings:** targeted announcements (all, role, department, lab) with priority and publish/expiry windows; system settings for college name, IANA timezone, and active academic session.
- **Analytics and exports:** live counts for accounts, academics, labs, enrollments, announcements, department summaries, and lab utilization; CSV exports for students, teachers, and labs with spreadsheet formula-injection neutralization. Admin submission analytics remains an explicit `available: false` placeholder pending the analytics phase; no synthetic metrics are displayed.
- **Audit and security:** every `/admin/*` page and `/api/v1/admin/*` endpoint requires server-side `SUPER_ADMIN` authorization; mutations enforce same-origin and JSON checks and write audit entries; a read-only audit log page supports search, filters, pagination, and metadata inspection.

## Phase 3 overview

- **Teacher workspace:** live dashboard with the selected assigned lab, active students, published/open assignments, question-bank counts, and upcoming deadlines; a validated lab switcher for teachers assigned to multiple labs; read-only lab overview, student roster with filters, student detail, and a submissions readiness page that explicitly marks submission review and grading unavailable until Phases 4–5.
- **Assignment management:** create/edit draft assignments with start/deadline, instructions, late policy, and batch targeting; add, update, remove, and reorder questions; publish (validating questions, future deadline, starter templates, visible/hidden tests, and limits), unpublish/archive, and delete drafts. Published/archived assignments, published or archived problems, and problems used in published assignments are locked for teachers.
- **Question Bank:** lab-scoped coding problems with title, description, input/output format, constraints, Easy/Medium/Hard difficulty, starter templates for Python/C/C++/Java/JavaScript, visible and hidden test cases, ordering, and execution time/memory limits. Problem status transitions enforce readiness, and problems attached to active (draft or published) assignments cannot be archived or deleted by teachers.
- **Scoping and security:** teacher lab scope is resolved from active `TeacherLabAssignment` rows plus the `cch_teacher_lab` selected-lab cookie (set only through the teacher-authenticated, same-origin `/api/v1/teacher/lab-context` endpoint and validated against active assignments on every request; stale values fall back deterministically), never from client-supplied `labId`; cross-lab resources return 404 and missing active labs return 403 `NO_ACTIVE_LAB`; mutations enforce same-origin and JSON checks, Zod validation, and audit logging.
- **Super Admin oversight:** admin assignment and problem-bank pages with live lists, details, and override support. Locked-content overrides require a recorded reason and write audit entries (`ASSIGNMENT_OVERRIDE_UPDATED`, `PROBLEM_OVERRIDE_UPDATED`, and question/test-case override actions); teacher attempts to use overrides are rejected.
- **Student assignment API:** `/api/v1/student/assignments` lists only published assignments in labs with active enrollment and matching batch targeting; detail responses filter hidden test cases at query time and expose only a hidden-test count. Draft or untargeted assignments return 404. The coding workspace was added in Phase 4.

## Phase 4 overview

- **Student workspace:** live dashboard with solved/attempted problems, submission counts, acceptance rate, current streak, upcoming deadlines, difficulty progress, recent activity, and lab enrolment; problem bank with search/difficulty/progress filters and pagination; targeted assignment list/detail pages; lab details; and own submission history/detail pages. Every value comes from PostgreSQL.
- **Coding workspace:** Monaco Editor with per-language starter code, language selector for Python, C, C++, Java, and JavaScript, problem description/input/output/constraints, visible sample tests and hidden-test count, optional custom input, Run and Submit actions, live polling for `PENDING`/`RUNNING`, verdict badges, compile output, visible test output, and execution time/memory. Desktop problem/editor panels are resizable with a pointer-draggable, keyboard-accessible ARIA separator (Left/Right arrow steps, Home/End bounds, double-click reset); mobile layouts use Problem/Code/Results tabs.
- **Run vs Submit:** Run executes only visible sample tests or one custom input and never affects progress or scores; Submit executes all visible and hidden tests. Only an `ACCEPTED` graded submission marks a problem `SOLVED` in `StudentProgress`.
- **Secure execution pipeline:** the web process never compiles or runs student code. It validates source/custom-input sizes, checks access and assignment windows, applies Redis-backed per-user run/submit rate limits (`429 RATE_LIMITED` with `Retry-After`), creates a `PENDING` submission, and enqueues a BullMQ job containing only the submission ID (`jobId = submissionId`).
- **Worker and Judge0 CE:** a separate BullMQ worker claims submissions idempotently (`PENDING → RUNNING`), loads tests server-side, calls Judge0 CE over the internal Docker network with CPU/wall time, memory, process/thread, file-size, network-disabled, and output-truncation limits, maps Judge0 statuses to stable verdicts, retries transient failures with exponential backoff, and reaps stale `RUNNING` submissions as `SYSTEM_ERROR`. Queue failures mark the submission `SYSTEM_ERROR` and return `503 SUBMISSION_QUEUE_UNAVAILABLE`. Judge0 CE 1.13.1 limitation: cgroup OOM kills map to Runtime Error (status 12) because Judge0 has no distinct memory-exceeded status, so real memory-limit violations surface as `RUNTIME_ERROR` (internal `MEMORY_LIMIT_EXCEEDED` handling remains defensive).
- **Hidden-test protection:** hidden test inputs/expected outputs are never queried for student workspace responses, and hidden `SubmissionResult` rows are stored without stdout/stderr. Student DTOs expose only order, verdict, time, and memory for hidden results; `SYSTEM_ERROR` hides internal details. Students can only read their own submissions; foreign or malformed IDs return `404`.
- **Database:** Phase 4 migration adds `SubmissionStatus`, `Submission` (including `startedAt`), `SubmissionResult`, and `StudentProgress` with SQL checks for timelines, metrics, run-only custom input, progress status, and accepted/attempted consistency.

## Phase 5 overview

- **Teacher submission dashboard and review:** `/teacher/submissions` lists lab-scoped graded submissions and run-only executions with search, assignment/student/batch/status/date filters, sorting, pagination, and lab-scoped filter options. `/teacher/submissions/[id]` shows source code, timestamps, compile/runtime output where permitted, visible/custom-run results, verdicts, attempt history, latest-accepted indicator, and same-student side-by-side comparison. Cross-lab IDs and cross-student comparisons return `404`; hidden test inputs/outputs, hidden result stdout/stderr, and non-run-only top-level stdout/stderr are stripped from teacher responses.
- **Automatic grading:** assignment-linked accepted submissions earn per-question credit inside serialized transactions; an on-time accepted submission earns full points, a late accepted submission earns the configured floor penalty only when late submission is allowed (otherwise zero), and non-accepted verdicts earn zero. Recalculation runs in the judge worker's verdict transaction and after assignment deadline/late-policy/question changes, using advisory locks for idempotency; finalized `REVIEWED` grades are skipped unless a super-admin override explicitly recalculates them. Removing a question with submissions or grade rows returns `409 QUESTION_HAS_GRADES`.
- **Gradebook, manual grading, and feedback:** `/teacher/grades` provides a lab-scoped, searchable/filterable/sortable/paginated gradebook including not-submitted students and assignment selection; `/teacher/grades/[studentId]` shows per-question and assignment scores, feedback, attempt history, and adjustment history, with editor controls for assignment/question marks, feedback, finalization, and recalculation. Teachers can adjust within assignment/question maximums with a required reason; every manual change is an append-only `MarksAdjustment` plus an `AuditLog` entry with previous/updated marks, reason, actor, and timestamp. Finalization sets `REVIEWED`, `gradedById`, and `finalizedAt`; teacher mutations on finalized grades return `409 GRADE_FINALIZED`. Super Admin grade pages (`/admin/grades`, `/admin/grades/[studentId]`) provide global access and audited overrides requiring `overrideReason`.
- **Student evaluation and completion:** `/student/assignments` and `/student/assignments/[id]` show question completion (`ACCEPTED`, `ATTEMPTED`, `NOT_STARTED`), latest submission links, and evaluation status; `/student/grades` and `/student/grades/[assignmentId]` expose only the student's own evaluation for published targeted assignments. Marks, per-question scores, and feedback remain hidden until `REVIEWED`; finalized evaluations show marks, percentage, late status, feedback, per-question feedback, attempt counts, and grade history (automatic plus manual with previous/new score and timestamp, without internal reasons or actor IDs). Draft, untargeted, foreign-student, and other-lab records return `404`.
- **Teacher analytics and reports:** `/teacher/analytics` and `/api/v1/teacher/analytics` compute DB-backed lab, assignment, batch, and question metrics (assigned students, submissions, completion rate, accepted rate, graded students, average/highest/lowest marks, question performance, pending evaluation) with no fake stats. CSV and PDF exports (`/api/v1/teacher/exports?type=lab-performance|assignment-results&format=csv|pdf`) are lab-scoped, audited (`LAB_PERFORMANCE_EXPORTED` / `ASSIGNMENT_RESULTS_EXPORTED`), use UTF-8 BOM + formula protection for CSV and a dependency-free Helvetica PDF generator (`src/lib/pdf.ts`) for PDF, and never expose hidden tests.
- **Roadmap additions delivered:** late-policy enforcement and configurable late penalty, grade recalculation on submission/deadline/question changes, teacher gradebook including not-submitted students, student assignment question completion/marks/feedback, 14-day daily submission/accepted activity plus existing difficulty/acceptance/streak progress, and teacher CSV/PDF lab-performance and assignment-results exports.
- **Database:** Phase 5 migration `20261222120000_phase5_grading_and_evaluation` adds `GradeStatus`, `AssignmentGrade`, `QuestionGrade`, and append-only `MarksAdjustment` with uniqueness, range/target/finalization/reason checks, and foreign keys.
- **Security and grading controls:** teacher grading reads/mutations resolve the active lab and targeted enrollment server-side; cross-lab resources return `404`; teacher/admin grading mutations enforce same-origin/JSON, Zod validation, and per-actor action rate limits (`120` per `60s`) plus `Retry-After`; manual adjustments, feedback, finalization, recalculation, overrides, and exports are audited. Students only read their own grades and never see adjustment reasons, actor IDs, other students, or hidden test content.

## Phase 6 overview

- **Leaderboards and rank snapshots:** college, department, and lab scopes across all-time, weekly (ISO week, Monday start), and monthly periods, stored in rebuildable `Leaderboard` snapshots. Weekly/monthly windows use the configured `college.timezone` setting (falling back to `Asia/Kolkata` when missing/invalid). The score is the sum of coding points (unique solved problems per period: Easy 10 / Medium 25 / Hard 50 by default), assignment points (each graded assignment contributes `round((finalScore / totalMarks) × 50)`, capped per period at 500 by default), and consistency points (current streak capped at 30 days + active days in the period capped at 30, 1 point per day each by default). Tie-breakers are total points, hard solved, medium solved, acceptance rate, earliest last accepted submission, then student ID. Run-only executions are excluded. Weights live in the `SystemSetting` key `leaderboard.weights` and can be tuned from `/admin/settings` (`#leaderboard-weights`) or rebuilt from `/admin/leaderboards`. Snapshots include all non-deleted students in scope (including zero-point students) and rank them deterministically. Redis caches leaderboard views for 30 seconds with a dirty marker and invalidation on relevant mutations, submission verdicts, and grade changes; PostgreSQL remains the source of truth. The worker runs an initial and periodic snapshot rebuild (`LEADERBOARD_REBUILD_INTERVAL_MS`, default 5 minutes).
- **Analytics dashboards:** `/admin/analytics` and `/api/v1/admin/analytics` are now fully live (the Phase 2 placeholder is replaced) with college rankings (all-time/weekly/monthly), 30-day submission/accepted trends, weekly and monthly activity windows in the college timezone, department performance (students, active enrollments, submissions, acceptance, assigned/completed pairs, completion rate, graded count, average percentage), lab performance, and existing account/academic/lab/enrollment/announcement counts. `/teacher/analytics` and `/api/v1/teacher/analytics` add 30-day lab submission trends, weekly/monthly lab activity, and lab leaderboard snapshots (all-time/weekly/monthly). Recharts line and bar charts (`src/components/analytics/activity-charts.tsx`) render only database-derived series; no chart, card, or report uses hard-coded metrics.
- **In-app notifications:** `/notifications` and `/api/v1/notifications` provide per-user notification lists (pagination, `unreadOnly`), unread counts (`/unread-count`), mark-one-read (`POST /api/v1/notifications/[id]/read`), and mark-all-read (`POST /api/v1/notifications/read-all`), with a header bell showing live unread counts. Non-owned/unknown notification IDs return `404`. Announcement create/update hooks fan out notifications to active targeted users (all/role/department/lab), and the worker's scheduled notification job (`NOTIFICATION_JOB_INTERVAL_MS`, default 60 seconds) fans out due announcements and creates 24-hour and 1-hour deadline reminders for active enrolled targeted students who have not completed all assignment questions. Unique `dedupeKey` values make fan-out and reminders idempotent.
- **Role-scoped global search:** `/search` and `GET /api/v1/search?q=...&limit=...` return only non-empty groups for the viewer's role: super admin (students, teachers, departments, labs, assignments, problems, announcements), teacher (students in the active lab, lab assignments, lab problems, live announcements), and student (published targeted assignments, visible problems, actively enrolled labs, live announcements). Draft, out-of-scope, and hidden-test content is never queried or returned; hrefs point to role-appropriate pages. The top bar includes a global search form.
- **Admin and teacher CSV/PDF reports:** `/admin/reports` and `GET /api/v1/admin/reports` generate `leaderboard`, `department-performance`, `lab-performance`, and `analytics-summary` reports in `csv` or `pdf` for admin-selected scopes/periods. `GET /api/v1/teacher/reports` (linked from `/teacher/leaderboard` and `/teacher/analytics`) generates lab-scoped `leaderboard`, `lab-performance`, and `assignment-results` reports. CSV exports use a UTF-8 BOM and spreadsheet formula-injection protection; PDFs use the dependency-free Helvetica/ASCII generator (`src/lib/pdf.ts`). Reports never include hidden test content; cross-lab/out-of-scope resources return `404`. Exports are audited (`ADMIN_REPORT_EXPORTED`, `TEACHER_REPORT_EXPORTED`, or the existing Phase 5 lab-performance/assignment-results export actions).
- **Role pages and navigation:** new pages are `/admin/leaderboards`, `/admin/reports`, `/teacher/leaderboard`, `/student/leaderboard`, shared `/notifications`, and shared `/search` (grouped under `src/app/(shared)` with an auth-enforcing layout and role-aware shell). `/admin/settings` includes the leaderboard weights form, and `/admin/leaderboards` includes an audited rebuild action. Navigation, breadcrumbs, the notification bell, and the global search form are wired to these routes; `src/proxy.ts` and server layouts/API wrappers enforce authentication and role checks.
- **Database and audit:** Phase 6 migration `20261223120000_phase6_leaderboards_notifications` adds `LeaderboardScope`, `LeaderboardPeriod`, and `NotificationType` enums plus `Leaderboard` and `Notification` models, uniqueness/indexes, and domain checks. Privileged mutations write audit entries (`LEADERBOARD_WEIGHTS_UPDATED`, `LEADERBOARDS_REBUILT`, `ADMIN_REPORT_EXPORTED`, etc.); leaderboard snapshot computation and notifications are deterministic and idempotent.

## Phase 7 overview

- **Security hardening:** `src/proxy.ts` emits a per-request nonce-based Content Security Policy (`script-src 'self' 'nonce-…' 'strict-dynamic'`, no third-party origins; `object-src 'none'`, `frame-ancestors 'none'`), strict API CSP, and static security headers also configured in `next.config.ts`; production environment validation rejects non-HTTPS `NEXTAUTH_URL`, placeholder/low-entropy `NEXTAUTH_SECRET`/`JUDGE0_AUTH_TOKEN`, and default/weak database passwords; secure cookies are derived from the HTTPS scheme; `getClientIp` prefers proxy-overwritten `X-Real-IP` and otherwise the last `X-Forwarded-For` entry; Caddy overwrites forwarding headers to prevent rate-limit spoofing. `tests/unit/security-hardening.test.ts` (15 tests) covers CSP/headers, environment validation, cookie derivation, a source scan for unsafe HTML sinks, and static mutation-wrapper CSRF coverage; `tests/integration/security-audit.test.ts` (5 tests) covers hidden-test sentinel redaction, cross-student/cross-lab IDOR, role boundaries, CSRF/content-type guards across route wrappers, literal XSS storage/unsafe notification links, and spoofed proxy headers. Root overrides `dompurify@3.5.2`, `deepmerge-ts@8.0.3`, and `effect@3.22.6` resolved the monaco/DOMPurify and Prisma CLI advisories; `npm audit` reports **0 vulnerabilities** (0 info/low/moderate/high/critical) on 2026-12-26, and Prisma validate/generate/migrate status/migrate deploy, full suites, and fresh images were re-verified. Residual compatibility risk of forcing transitive Prisma tooling versions is documented in [`docs/security.md`](docs/security.md). Runtime verification also caught and fixed a missing `JUDGE0_AUTH_TOKEN` on `web` and upstream Judge0 startup secret dumping (patched read-only startup scripts suppress the env dump; fresh logs contain 0 secret matches).
- **E2E and accessibility:** Playwright (`@playwright/test`) runs against a production build with the real worker code, a local test database/Redis, and `scripts/mock-judge0.ts` (plumbing only, not real Judge0 evidence). Auth is set up once per role via storage state; specs cover RBAC, full student-to-submission-to-teacher-grade flow, nonce CSP/headers/CSRF/cookies, WCAG 2.1 AA axe scans in light/dark themes (using `@axe-core/playwright`), keyboard skip link/labels/split-pane/reduced-motion, and responsive checks at mobile (Pixel 7 + keyboard-sized viewport), tablet, laptop, and desktop. Accessibility token/contrast, account-menu name, focusable table scroll regions, and warning/destructive color fixes landed in shared UI components. See [`docs/accessibility.md`](docs/accessibility.md).
- **Performance and data review:** `scripts/query-plan-review.ts` measured 37 representative queries on a synthetic 2,500-student/200-problem/120,000-submission dataset. Exactly one index was added (`Submission_submittedAt_id_idx` via migration `20261225120000_phase7_submission_timeline_index`) after the teacher lab-scoped submission page dropped from a sequential scan + sort (14.5 ms baseline in the review; 55.28 ms initial capture) to ~0.33–0.62 ms; full-scan counts and leaderboard rebuild aggregates were intentionally left unindexed. Admin analytics now uses parameterized SQL aggregates and leaderboards use flat raw SQL loads with per-scope single-flight rebuild coalescing and a cached timezone formatter. Local load tests (`npm run perf:load`: 784 requests/15 s, 0 errors, p95 417 ms; 1,630 requests/35 s, 0 errors, p95 416 ms) and queue load (`npm run perf:queue`: 100 jobs, 15.36 jobs/s, all `ACCEPTED`, 0 queue failures against mock Judge0/WSL Redis 8) are recorded in [`docs/performance.md`](docs/performance.md).
- **Deployment and operations hardening:** `docker-compose.yml` requires `POSTGRES_PASSWORD` (no default), binds `web` to loopback only, passes `ALLOW_INSECURE_LOCAL_HTTP` and `JUDGE0_AUTH_TOKEN` to `web`/`worker`, adds a loopback worker health endpoint (`/health`, default port 3001) with a Compose health check, adds a Judge0 server TCP health check, and mounts read-only patched Judge0 startup scripts (`docker/judge0-server.sh`, `docker/judge0-worker.sh`) that suppress the upstream `export | sudo tee /api/environment` secret dump. `docker-compose.prod.yml` + `docker/Caddyfile` add a TLS-terminating Caddy reverse proxy on 80/443, remove `web`'s host port, force `ALLOW_INSECURE_LOCAL_HTTP=false`, enforce HTTPS `NEXTAUTH_URL`, and overwrite proxy headers. `scripts/backup-postgres.sh` / `scripts/restore-postgres.sh` implement daily custom-format `pg_dump` backups with archive validation, SHA-256 checksums, default 14-day retention, and checksum/archive-verified restores; a local PostgreSQL 18 restore drill and a Docker/Compose-mode drill (2026-12-26, Compose `postgres` on Docker Desktop/WSL2) both passed with matching counts, `--clean` restore, and retention pruning. Runtime verification on Docker Desktop/WSL2 (2026-12-26, not native Linux) passed fresh `web`/`migrate`/`worker` image builds, base-stack healthchecks, production Caddy localhost HTTPS/redirect/HSTS/nonce-CSP/secure-cookie/header-overwrite checks, network/privilege isolation, Judge0 auth/config/Redis-auth checks, Docker-mode smoke (43 checks), and the Docker-mode backup/restore drill. The runbook is [`docs/production-operations.md`](docs/production-operations.md). CI adds Phase 7 env values, live BullMQ config, and a separate Playwright E2E job.
- **Honest blocked status:** Compose config validation passes statically for the base stack and production overlay, and local tests/load/backup-restore plus Docker Desktop/WSL2 runtime checks pass, but no native Linux Docker Engine host was available. Public-DNS/ACME TLS issuance, native Linux production deployment, and real Judge0 CE execution remain blocked: direct authenticated probes for Python, C, C++, Java, and JavaScript on Docker Desktop/WSL2 all returned HTTP 201 then status `13 Internal Error` with missing `/box/<source>` (WSL2 cgroup v2 only; cgroup v1 memory mount denied), and Judge0 `/workers` returned `available: 0` while Resque workers consumed submissions. Phase 7 remains incomplete until the native Linux/ACME/Judge0 checks in [`docs/docker-verification.md`](docs/docker-verification.md) section 12.5 are executed and recorded.
- **Final acceptance attempt (2026-12-26):** before deployment checks, the host environment was re-verified as Windows 11 with only local `npipe` Docker Desktop/WSL2 contexts (`docker info`: `OS=Docker Desktop`, kernel `6.18.58.1-microsoft-standard-WSL2`) and no remote native Linux Docker/SSH context. Deployment-specific native-Linux checks in [`docs/docker-verification.md`](docs/docker-verification.md) section 12.5 remain **BLOCKED / NOT TESTED**; Docker Desktop/WSL2 was not treated as native Linux. Environment-independent checks were re-run and passed: lint (0 warnings), typecheck, unit 26 files / 240 tests, integration 30 files / 134 tests (0 skipped), E2E 26 tests (including production build), explicit `npm run build`, smoke 43 checks, local PostgreSQL 18.7 backup/restore drill (223,077-byte archive, SHA-256 OK, matching counts, `--clean`, retention pruning), Prisma validate/migrate status (7 migrations up to date), and `npm audit` 0 vulnerabilities. No application, security, or Compose changes were made.

## Tech stack

| Area | Choice |
|---|---|
| Runtime / package manager | Node.js 24 (`.nvmrc`), npm with committed `package-lock.json` |
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript 5.9 strict |
| UI | Tailwind CSS 4, shadcn-style primitives, Radix UI, Lucide, Recharts, next-themes, sonner |
| Data | PostgreSQL 17, Prisma 6 |
| Auth | Auth.js (`next-auth` v4) Credentials + JWT, `@node-rs/argon2` (Argon2id) |
| Cache / queues / limits | Redis (`ioredis`) and BullMQ (requires Redis 5+; Redis 7 in Docker/CI) |
| Code execution | Judge0 CE (`judge0/judge0:1.13.1`) in isolated internal Compose services; separate BullMQ worker |
| Editor | Monaco Editor (`@monaco-editor/react`; `dompurify` overridden to 3.5.2) |
| Validation | Zod 4, react-hook-form |
| E2E / accessibility | Playwright (`@playwright/test`) + `@axe-core/playwright`; Chromium desktop + Pixel 7 emulation, mock Judge0 for E2E only |

## Prerequisites

- Node.js 24 and npm (versions pinned by `.nvmrc` and `package-lock.json`)
- Docker Desktop/Engine (recommended: provides PostgreSQL, Redis, Judge0 CE, and the worker), **or** a local PostgreSQL 17 server, a Redis 5+ server (Redis 7 recommended for BullMQ), and a reachable Judge0 CE instance

## Quick start (Docker development services + host Next.js)

1. Create the environment file and replace secrets:

   ```bash
   cp .env.example .env
   # PowerShell: Copy-Item .env.example .env
   ```

   Edit `.env` and set at least `NEXTAUTH_SECRET` (32+ characters), `SEED_ADMIN_PASSWORD`, and `SEED_DEMO_PASSWORD`. For the full Compose stack also set `POSTGRES_PASSWORD` (required, no default; at least 12 characters and URL-safe or percent-encoded), `JUDGE0_AUTH_TOKEN`, `JUDGE0_POSTGRES_PASSWORD`, and `JUDGE0_REDIS_PASSWORD`; `docker-compose.yml` fails fast if any required secret is missing. Generate a secret with:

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

To execute submissions locally outside Compose, keep `npm run judge:local` running in a second terminal alongside the app. It starts a development-only Judge0-compatible runner on loopback (`127.0.0.1:2358`) that executes Python, C, C++, Java, and JavaScript with the locally installed toolchains, then starts the BullMQ judge worker pointed at that runner. The runner is **unsandboxed**, refuses to start in production, and must not be exposed to a network; the worker still requires Redis 5+ configured through `REDIS_URL` (Redis 7+ recommended for BullMQ). You can also start the pieces separately with `npm run judge0:local` and `npm run worker` (against a reachable Judge0 CE instance using `JUDGE0_URL`/`JUDGE0_AUTH_TOKEN`), or use `docker compose up -d --build` for the full self-contained stack including Judge0 CE (see [Docker](#docker)).

### Alternative without Docker (embedded PostgreSQL fallback)

On machines without Docker, `scripts/local-db.ts` can start an embedded PostgreSQL 17 cluster on port 5433 and create both databases:

```bash
npm run db:local:start   # keep running; press Ctrl+C to stop
npm run db:local:stop    # stops the local cluster
```

Point `DATABASE_URL` and `TEST_DATABASE_URL` in `.env` at `127.0.0.1:5433` (instead of 5432), then run the same generate/migrate/seed commands. Redis must still be running and reachable via `REDIS_URL`; on Windows, a local Redis server or portable Redis build can be used during development. Use Redis 7 when possible — BullMQ requires Redis 5+ and rejects older servers; local integration tests inject memory rate limiting/fake queue clients when Redis 5+ is unavailable.

## Seeded development accounts

`npm run db:seed` never prints passwords. It creates or updates:

| Role | Email | Password source |
|---|---|---|
| Super Admin | `SEED_ADMIN_EMAIL` (default `admin@collegecodehub.local`) | `SEED_ADMIN_PASSWORD` |
| Teacher | `teacher@collegecodehub.local` | `SEED_DEMO_PASSWORD` |
| Student | `student@collegecodehub.local` | `SEED_DEMO_PASSWORD` |

The seed also creates Phase 2, Phase 3, and Phase 4 demo data: CSE and ECE departments, 8 semesters, the active `2026-2027` and inactive `2025-2026` academic sessions, CSE and ECE batches and courses, the active lab `LAB-PROG-1` assigned to the demo teacher, a draft `LAB-NET-1` lab, a lab batch, an active student enrollment, a weekly lab schedule, a global announcement, Phase 3 coding content (published problem `Sum of Digits` with Python, C, C++, Java, and JavaScript starter templates plus visible/hidden tests, draft problem `Reverse a String`, and published whole-lab assignment `Loops and Number Basics` due 2027-01-15), and minimal system settings. Phase 5 adds no demo grade data: no fake submissions, progress rows, `AssignmentGrade`, `QuestionGrade`, or `MarksAdjustment` rows are seeded; those are created only by real runs/submissions, the judge worker, and authorized grading actions. Phase 6 also adds no fake notifications, leaderboard snapshots, or `leaderboard.weights` setting: notifications are dispatched by jobs/announcement hooks, snapshots are calculated lazily/periodically from real submissions and grades, and the weights setting is written when an admin saves weights (defaults apply until then). The seed is idempotent and preserves existing account passwords when re-run. It refuses to run with `NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=true` is set explicitly.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string used by the app and Prisma CLI |
| `TEST_DATABASE_URL` | Integration tests | Dedicated test database; its name must contain `test` |
| `REDIS_URL` | Yes | Redis connection string |
| `NEXTAUTH_URL` | Yes | Public application URL, e.g. `http://localhost:3000` for local development or `https://code.example.edu` in production. Production requires HTTPS (and secure cookies/HSTS) unless the loopback-only local escape hatch is enabled. |
| `NEXTAUTH_SECRET` | Yes | At least 32 characters; generate a random value. Production rejects placeholder and low-entropy values. |
| `ALLOW_INSECURE_LOCAL_HTTP` | No | Default `false`. Loopback-only escape hatch for local production-build verification (`http://localhost`/`127.0.0.1`); ignored for non-loopback hosts and forced to `false` by `docker-compose.prod.yml`. Never enable on a public deployment. |
| `SESSION_MAX_AGE_SECONDS` | No | JWT session lifetime, default `28800` (8 hours; min 300, max 604800) |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, or `error` (default `info`) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_NAME` | Seed | Super Admin identity created by the seed |
| `SEED_ADMIN_PASSWORD` / `SEED_DEMO_PASSWORD` | Seed | Must satisfy the password policy (12+ chars, upper, lower, number, symbol) |
| `ALLOW_PRODUCTION_SEED` | Production seed only | Must be `"true"` to allow the development seed with `NODE_ENV=production` |
| `LOCAL_DB_PORT` | No | Port for the embedded PostgreSQL fallback (default `5433`) |
| `SMOKE_BASE_URL` | Smoke test only | Overrides the server URL used by `npm run smoke` |
| `SMOKE_LIVE_EXECUTION` | Smoke test only | Set to `"true"` to poll live Run submissions through Judge0 for all five languages (requires the worker and Judge0 CE) |
| `JUDGE0_URL` | Worker | Judge0 CE base URL, default `http://localhost:2358` (Compose worker uses `http://judge0-server:2358`) |
| `JUDGE0_AUTH_TOKEN` | Compose / Judge0 | Judge0 `X-Auth-Token` authentication token; required by the Compose stack and passed to Judge0 as `AUTHN_TOKEN`. Production validation requires a strong non-placeholder value. |
| `JUDGE0_REQUEST_TIMEOUT_MS` / `JUDGE0_POLL_INTERVAL_MS` / `JUDGE0_POLL_MAX_ATTEMPTS` / `JUDGE0_MAX_OUTPUT_CHARS` | Worker | Judge0 request timeout (default 15000 ms), poll interval (500 ms), max poll attempts (120), and output truncation (10000 chars) |
| `JUDGE0_LANGUAGE_ID_PYTHON` / `_C` / `_CPP` / `_JAVA` / `_JAVASCRIPT` | Worker | Server-side Judge0 language IDs (defaults 71, 50, 54, 62, 63) |
| `JUDGE0_POSTGRES_DB` / `JUDGE0_POSTGRES_USER` / `JUDGE0_POSTGRES_PASSWORD` | Compose Judge0 | Dedicated Judge0 CE database credentials; password is required by `docker-compose.yml` |
| `JUDGE0_REDIS_PASSWORD` | Compose Judge0 | Required Redis password for Judge0 CE's dedicated Redis service |
| `JUDGE0_WORKER_COUNT` | Compose Judge0 | Judge0 worker parallelism in `judge0-worker` (default `2`) |
| `SUBMISSION_QUEUE_NAME` / `SUBMISSION_QUEUE_PREFIX` | Web + worker | BullMQ queue name and key prefix (defaults `code-submissions` and `college-code-hub`) |
| `SUBMISSION_MAX_SOURCE_CHARS` / `SUBMISSION_MAX_CUSTOM_INPUT_CHARS` | Web + worker | Source code (65536) and run-only custom input (10000) character limits |
| `SUBMISSION_RUN_RATE_LIMIT` / `SUBMISSION_RUN_RATE_WINDOW_SECONDS` | Web | Per-user Run rate limit (default 10 per 60 seconds) |
| `SUBMISSION_SUBMIT_RATE_LIMIT` / `SUBMISSION_SUBMIT_RATE_WINDOW_SECONDS` | Web | Per-user Submit rate limit (default 5 per 60 seconds) |
| `SUBMISSION_JOB_ATTEMPTS` / `SUBMISSION_JOB_BACKOFF_MS` | Web + worker | BullMQ job attempts (default 3) and exponential backoff base (default 2000 ms) |
| `SUBMISSION_ENQUEUE_TIMEOUT_MS` | Web | Maximum wait for enqueue before returning `503 SUBMISSION_QUEUE_UNAVAILABLE` (default 5000 ms) |
| `SUBMISSION_STUCK_TIMEOUT_MS` / `SUBMISSION_WORKER_CONCURRENCY` / `SUBMISSION_SWEEP_INTERVAL_MS` | Worker | Stale `RUNNING` sweep threshold (600000 ms), worker concurrency (4), and sweep interval (60000 ms) |
| `LEADERBOARD_REBUILD_INTERVAL_MS` | Worker | Periodic leaderboard snapshot rebuild interval (default 300000 ms; min 5000, max 3600000); worker also runs one rebuild at startup |
| `NOTIFICATION_JOB_INTERVAL_MS` | Worker | Periodic announcement fan-out and deadline reminder interval (default 60000 ms; min 5000, max 3600000); worker also runs one dispatch at startup |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose | Database credentials for Compose services. `POSTGRES_PASSWORD` is required by `docker-compose.yml` with no default (at least 12 characters; use URL-safe/hex or percent-encode reserved characters). Production app validation also rejects weak/placeholder DB passwords. |
| `POSTGRES_PORT` / `REDIS_PORT` | Compose dev | Host port mappings in `docker-compose.dev.yml` |
| `APP_PORT` | Compose | Loopback host port for the web container in `docker-compose.yml` (`127.0.0.1:${APP_PORT:-3000}:3000`; default `3000`). No web host port is published in `docker-compose.prod.yml`. |
| `APP_DOMAIN` | Production TLS overlay | Public DNS name Caddy obtains a certificate for (e.g. `code.example.edu`); `NEXTAUTH_URL` must be the matching `https://` origin. |
| `WORKER_HEALTH_PORT` | Worker | Loopback worker liveness endpoint port (default `3001`, min 1024, max 65535). Compose healthcheck probes `/health`; no host port is published. |
| `BACKUP_DIR` / `BACKUP_RETENTION_DAYS` / `BACKUP_PREFIX` | Backup script | Backup output directory (default `./backups`), retention days (default `14`; always keeps newest), and filename prefix (default `college_code_hub`). |
| `TARGET_DATABASE_URL` / `COMPOSE_FILES` | Restore/backup scripts | Local restore target database URL (or `--target-url`), and Compose file list for `--docker` mode (default `docker-compose.yml`). |
| `LIVE_BULLMQ_REDIS_URL` | Integration tests | Dedicated Redis 5+ logical DB (default DB 15 recommended) to enable the live BullMQ tests; all 134 integration tests pass when set alongside `REDIS_URL` to Redis 7+/8. |
| `E2E_REDIS_URL`, `E2E_WEB_PORT`, `E2E_MOCK_JUDGE0_PORT`, `E2E_WORKER_HEALTH_PORT` | E2E tests | Playwright test Redis URL (flushed each run), web port (default `3100`), mock Judge0 port (default `3110`), and worker health port (default `3101`). See `tests/e2e/env.ts`. |
| `PERF_DATABASE_URL`, `PERF_JSON_OUT`, `LOAD_BASE_URL`, `LOAD_JSON_OUT`, `LOAD_MAX_ERROR_RATE`, `QUEUE_LOAD_DATABASE_URL`, `QUEUE_LOAD_REDIS_URL`, `QUEUE_LOAD_JSON_OUT` | Performance scripts | Synthetic query-plan/load/queue-load settings; scripts refuse non-test/perf DB names and never target production data. See `.env.example`. |

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start Next.js development server |
| `npm run worker` | Start the BullMQ judge worker locally (loads `.env` via `tsx -r dotenv/config`) |
| `npm run judge:local` | Start the development-only local code runner plus the judge worker (unsandboxed; requires Redis 5+) |
| `npm run judge0:local` | Start only the development-only local code runner on `127.0.0.1:2358` |
| `npm run build` | Production build (standard output; Docker builds set `NEXT_OUTPUT=standalone`) |
| `npm run start` | Start the production server (`next start`) |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:unit` | Pure unit tests (no database/Redis required) |
| `npm run test:integration` | Database/service integration tests against `TEST_DATABASE_URL` |
| `npm run test` | Unit tests followed by integration tests |
| `npm run smoke` | HTTP smoke test against a running, seeded server |
| `npm run test:e2e` | Production build (`pretest:e2e`) then Playwright E2E (setup + Chromium desktop + Pixel 7 mobile; requires `TEST_DATABASE_URL` and `E2E_REDIS_URL`) |
| `npm run perf:query-plan` | Seed synthetic scale data into `TEST_DATABASE_URL`/`PERF_DATABASE_URL` and run `EXPLAIN (ANALYZE, BUFFERS)` review (`scripts/query-plan-review.ts`) |
| `npm run perf:load` | Mixed authenticated dashboard/API load test against `LOAD_BASE_URL` (`scripts/load-test.ts`) |
| `npm run perf:queue` | BullMQ queue load test with mock Judge0 on a dedicated test DB/Redis DB (`scripts/queue-load-test.ts`) |
| `npm run verify` | Lint, typecheck, tests, and production build |
| `bash scripts/backup-postgres.sh` | Daily custom-format PostgreSQL backup with archive validation, SHA-256 checksum, and retention pruning (local or `--docker`; see [`docs/production-operations.md`](docs/production-operations.md)) |
| `bash scripts/restore-postgres.sh <dump>` | Checksum/archive-verified PostgreSQL restore with row-count verification (local or `--docker`; supports `--clean`) |
| `npm run db:generate` | Regenerate Prisma Client |
| `npm run db:migrate` | Create/apply a development migration (`prisma migrate dev`) |
| `npm run db:migrate:deploy` | Apply committed migrations (deploy/CI/local setup) |
| `npm run db:seed` | Run the idempotent development seed |
| `npm run db:studio` | Open Prisma Studio |
| `npm run db:local:start` / `db:local:stop` | Start/stop the embedded PostgreSQL fallback on port 5433 |

## Testing

- **Unit tests** (`tests/unit`): **26 files / 240 tests passed** on 2026-12-26 (post-override re-run). Covers Argon2id hashing/verification/rehash detection, validation schemas through Phase 6, role/callback/redirect rules, session validity logic, rate limiter stores (including Lua script parsing and fallback), API errors/CSRF/content-type/request-body helpers, admin/teacher/student/shared route auth/CSRF wrappers, Phase 3 scope/readiness/lock/override helpers, Phase 4 Judge0 client request/limit/verdict mapping, Phase 5 grading helpers and PDF generator, Phase 6 leaderboard formulas/timezone windows/ranking/notifications/search/reports, and Phase 7 security hardening (`tests/unit/security-hardening.test.ts`, 15 tests: CSP/headers, production env validation, secure-cookie derivation, unsafe HTML sink scan, mutating route-wrapper CSRF scan) and worker health endpoint (`tests/unit/worker-health.test.ts`, 3 tests).
- **Integration tests** (`tests/integration`): **30 files / 134 tests passed, 0 skipped** on 2026-12-26 (post-override re-run) with `REDIS_URL=redis://127.0.0.1:6380` and `LIVE_BULLMQ_REDIS_URL=redis://127.0.0.1:6380/15` (WSL Redis 8). Covers database constraints through Phase 6, authentication/lockout/rate limiting/session invalidation, Phase 2 admin/reference/lab lifecycle/enrollment/schedule/announcement/audit/analytics/exports, Phase 3 problem/assignment lifecycle/publish readiness/locking/overrides/student targeting/hidden-test filtering, Phase 4 student scoping/submission creation/permissions/rate limits/source limits/Judge0 worker idempotency/retries/stuck recovery/progress/hidden-result redaction/API guards, Phase 5 grading/late policy/advisory-lock recalculation/adjustments/feedback/finalization/super-admin overrides/teacher submission redaction/gradebook/student privacy/analytics/CSV/PDF exports, Phase 6 leaderboard scoring/timezone boundaries/scope/cache/weights/notifications/search/reports, and Phase 7 `security-audit.test.ts` (5 tests: hidden-test sentinel redaction + IDOR, role boundaries + teacher cross-lab 404s, all mutation-wrapper CSRF/JSON guards, literal XSS storage + unsafe notification-link rejection, spoofed proxy header IP/rate-limit/lockout). Tests run sequentially, apply migrations to the test database, truncate application tables between tests, and refuse to run unless the database name contains `test`. Without Redis 5+ configured, the live Redis rate-limit suite and the opt-in live BullMQ suite (`bullmq-live.test.ts`, 2 tests: real `jobId` deduplication, Worker retries with backoff, actual `src/worker/index.ts` entrypoint, HTTP Judge0 contract against a local mock server, Run/Submit persistence, hidden-output redaction, stale-submission sweep) skip themselves; the mock Judge0 server is not live Judge0 CE evidence. The live BullMQ test re-fetches the finished job before asserting `attemptsMade` after completion to avoid a race with BullMQ state propagation.
- **E2E tests** (`tests/e2e`, Playwright): **26 tests passed** (3 role auth-setup, 4 security/CSP/headers/CSRF/cookie, 5 authentication/RBAC, 7 accessibility/WCAG 2.1 AA, 4 responsive desktop, 1 full student run/submit → teacher adjust/finalize → student grade flow, 2 mobile responsive) on 2026-12-26 after final dependency overrides (earlier runs also passed 26/26). Run with:
  `$env:ALLOW_INSECURE_LOCAL_HTTP="true"; $env:E2E_REDIS_URL="redis://127.0.0.1:6380"; npm run test:e2e`
  (`pretest:e2e` runs `npm run build`; Playwright global setup truncates/reseeds the test DB named by `TEST_DATABASE_URL` and flushes the E2E Redis DB; `webServer` starts `scripts/mock-judge0.ts`, the real worker entrypoint, and the production server on ports 3110/3101/3100 by default). The mock Judge0 validates app/worker/Redis/BullMQ plumbing only; real Judge0 CE execution remains blocked.
- **Smoke test** (`scripts/smoke-test.ts`): **43 checks passed** on 2026-12-25 against a production build on the seeded test DB with `DATABASE_URL` set to `TEST_DATABASE_URL` so the server and script's direct Prisma queries share the same database (run `npm run build && npm run start` in one terminal, then `npm run smoke` in another, or set `SMOKE_BASE_URL`). It verifies health, public/protected redirects, login/logout for all roles, cross-role page/API denials, Phase 2–6 admin/teacher/student flows, hidden-test redaction, CSRF/content-type/validation guards, queue-unavailable fallback, leaderboards/reports/search/notifications, admin reset/forced password change/session invalidation, and cleanup of throwaway records. With `SMOKE_LIVE_EXECUTION=true` and a running worker + Judge0 CE it also executes a real Run in all five languages and polls to `ACCEPTED` (not run locally; Judge0 Isolate is blocked on WSL2, and requires a native Linux host). The same 43-check smoke passed in Docker/Compose mode against the running Compose stack on Docker Desktop/WSL2 on 2026-12-26. Requires seeded admin/demo credentials in `.env`.

## Docker

### Development services

```bash
docker compose -f docker-compose.dev.yml up -d
docker compose -f docker-compose.dev.yml logs -f postgres
docker compose -f docker-compose.dev.yml down        # add -v to delete data volumes
```

### Application stack

`docker-compose.yml` builds the web image from `docker/web.Dockerfile` and the worker image from `docker/worker.Dockerfile`, and runs `postgres`, `redis`, a one-shot `migrate` service (`prisma migrate deploy`), `worker` (BullMQ judge worker, non-root, no public ports), and the isolated Judge0 CE tier (`judge0-server`, `judge0-worker`, its own `judge0-db`, and `judge0-redis`), plus `web`.

```bash
cp .env.example .env   # set POSTGRES_PASSWORD, NEXTAUTH_SECRET, JUDGE0_AUTH_TOKEN, Judge0 DB/Redis passwords
# Local loopback-only HTTP verification: NEXTAUTH_URL=http://localhost:3000 + ALLOW_INSECURE_LOCAL_HTTP=true
docker compose up -d --build
docker compose ps
docker compose logs -f web
docker compose logs -f worker judge0-server
```

Production TLS deployment (Caddy reverse proxy on ports 80/443; requires Docker Compose v2.24.4+ for the `ports: !override` tag; `web` publishes no host port):

```dotenv
APP_DOMAIN="code.example.edu"
NEXTAUTH_URL="https://code.example.edu"
# ALLOW_INSECURE_LOCAL_HTTP is forced to "false" by the overlay; do not enable it in production.
```

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
```

The production overlay runs `caddy:2-alpine` with [`docker/Caddyfile`](docker/Caddyfile), which terminates TLS, sets HSTS, removes the `Server` header, overwrites `X-Real-IP`/`X-Forwarded-Proto` to prevent rate-limit spoofing, and proxies to `web:3000`. See [`docs/production-operations.md`](docs/production-operations.md) for DNS/firewall prerequisites, TLS options, daily backups, restore, upgrades, monitoring, and incident procedures.

Optional demo seed inside the Compose network (development bootstrap only):

```bash
docker compose run --rm -e NODE_ENV=development migrate npm run db:seed
```

The `migrate` service uses the builder image (with Prisma CLI and seed tooling); `web` runs the minimal Next.js standalone output as a non-root user, and `worker` runs `src/worker/index.ts` as a non-root user. PostgreSQL, Redis, the worker, and all Judge0 CE services are not published to the host in `docker-compose.yml`; the web app is bound to loopback only (`127.0.0.1:${APP_PORT:-3000}:3000`), and `docker-compose.prod.yml` removes that port so only Caddy publishes 80/443. `POSTGRES_PASSWORD` is required with no default. The web container health check calls `/api/v1/health`; the worker health check calls its loopback-only `/health` endpoint on `WORKER_HEALTH_PORT` (default 3001) reporting liveness and queue metadata only; `judge0-server` has a TCP health check against Puma port 2358. All of these health checks passed at runtime on Docker Desktop/WSL2 (2026-12-26) and should be re-verified on native Linux. Judge0 CE runs in privileged containers because its `isolate` sandbox requires them, uses its own database and password-protected Redis, has network access disabled for submissions, is reachable only over the internal Compose network at `http://judge0-server:2358` with `X-Auth-Token` authentication, and has its maximum CPU/wall/memory limits aligned with the application's validation bounds (`MAX_CPU_TIME_LIMIT=30`, `MAX_WALL_TIME_LIMIT=60`, `MAX_MEMORY_LIMIT=1048576`). Judge0 telemetry is disabled. Compose mounts read-only patched Judge0 startup scripts (`docker/judge0-server.sh`, `docker/judge0-worker.sh`) that suppress upstream Judge0's `export | sudo tee /api/environment` secret dump; fresh logs were verified free of `declare -x`/secret matches.

> Note: **Phase 7 native-Linux and live Judge0 verification remains blocked.** Compose config validation passes statically for the base stack and production overlay. On 2026-12-26, runtime checks were executed on Windows 11 + Docker Desktop (Linux containers/WSL2, not a native Linux Docker Engine host): fresh `web`/`migrate`/`worker` image build succeeded; the base stack started with `migrate` exit `0` and all healthchecks passing; a Docker-mode smoke test passed 43 checks against the Compose stack; a Docker-mode backup/restore/retention drill passed; and the production TLS overlay served Caddy HTTPS on `localhost` with HTTP→HTTPS `308`, HSTS, nonce CSP, `__Host-`/`__Secure-` Secure HttpOnly cookies, `web` unpublished, Judge0 unpublished, and spoofed forwarding headers ignored. `web` cannot resolve/reach Judge0 services while `worker` can; Judge0 auth/config/Redis auth and `enable_network` rejection passed. However, real Judge0 CE Isolate execution is **blocked on WSL2**: direct authenticated submissions for Python, C, C++, Java, and JavaScript all returned HTTP 201 then status `13 Internal Error` with missing `/box/<source>` files because Isolate cgroup v1 setup fails on the cgroup-v2-only WSL2 kernel, and `GET /workers` returned queue `1.13.1` with `available: 0` despite two Resque workers consuming jobs. Public-DNS/ACME certificate issuance was not tested (Caddy internal CA for `localhost` only), and native Linux Docker Engine deployment/verification remains required. The local mock Judge0 validates app/worker plumbing only and is not sandbox evidence. Judge0 CE 1.13.1 also reports cgroup OOM kills as Runtime Error (status 12) with no distinct memory-exceeded status. Details and the native-Linux checklist are in [`docs/docker-verification.md`](docs/docker-verification.md) sections 12.4–12.5.

See [`docs/docker-verification.md`](docs/docker-verification.md) for the deployment/verification runbook, historical Phase 4 WSL2 record, and 2026-12-26 Docker Desktop/WSL2 runtime evidence, and [`docs/production-operations.md`](docs/production-operations.md) for the Phase 7 production topology, TLS overlay, daily backup/retention/restore, monitoring, incident, and upgrade procedures.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with PostgreSQL 17 and Redis 7 service containers in two jobs:

- **verify:** `npm ci`, Prisma validate/generate, `prisma migrate deploy` + seed, lint, typecheck, unit and integration tests (with `LIVE_BULLMQ_REDIS_URL=redis://localhost:6379/15` and Phase 7 env values including `ALLOW_INSECURE_LOCAL_HTTP=true` for loopback production build/smoke in CI only), production build, reset/reseed, and smoke test against the production server.
- **e2e:** installs Playwright Chromium (`npx playwright install --with-deps chromium`), applies Prisma setup, runs `npm run test:e2e` against test PostgreSQL/Redis, and uploads Playwright report/traces artifacts on failure. The `ALLOW_INSECURE_LOCAL_HTTP` flag is loopback-only and is rejected/forced false by the production Compose overlay.

## Security notes

- Passwords are hashed with Argon2id (memory 19 MiB, time cost 2, parallelism 1); weaker stored hashes are transparently rehashed after a successful login.
- JWT claims are never trusted alone: server components and route handlers reload the user and verify status, role, soft-delete state, and `sessionVersion` from PostgreSQL.
- Mutating custom APIs require `Origin`/`Referer` same-origin validation and `Content-Type: application/json`. Auth.js endpoints retain their built-in CSRF token protection.
- Login responses are generic; lockout, rate-limit, rehash, and authentication events are recorded in `AuditLog` without secrets.
- Teacher resources are always scoped through the active `TeacherLabAssignment`, not client-provided lab IDs; student assignment and workspace responses filter hidden test cases at the query level and expose only a hidden-test count.
- Student code is never executed in the Next.js process: only the BullMQ worker calls Judge0 CE over the internal Docker network with CPU, wall-time, memory, process/thread, file-size, network-disabled, and output-truncation limits. Worker payloads contain only the submission ID.
- Hidden submission results store no stdout/stderr, student DTOs expose only order/verdict/time/memory for hidden cases, and students can read only their own submissions (foreign IDs return 404).
- Run/Submit endpoints enforce source/custom-input size limits, per-user Redis-backed rate limits with `Retry-After`, assignment access windows, same-origin and JSON checks, and queue failure fallbacks (`503 SUBMISSION_QUEUE_UNAVAILABLE`).
- Grading is server-scoped: teacher submission/grade/analytics/export queries and mutations resolve the active `TeacherLabAssignment` and targeted enrollment; cross-lab assignment/student/batch IDs return `404`. Teacher grading mutations enforce same-origin/JSON, Zod validation, per-actor action rate limits with `Retry-After`, and assignment/question maximums. Finalized `REVIEWED` grades reject teacher changes with `409 GRADE_FINALIZED`; only audited Super Admin overrides with `overrideReason` may change finalized marks/feedback/finalization, and removing graded questions is rejected with `409 QUESTION_HAS_GRADES`.
- Manual adjustments are append-only `MarksAdjustment` rows and every grading mutation writes an `AuditLog` entry with previous/updated marks, reason, override reason (when applicable), actor, and timestamp (`GRADE_MARKS_ADJUSTED`, `GRADE_FEEDBACK_UPDATED`, `GRADE_FINALIZED`, `GRADE_RECALCULATED`, `GRADE_OVERRIDE_*`). Student evaluation APIs/pages expose only the student's own targeted published assignment records; marks, per-question scores, and feedback are withheld until `REVIEWED`, and adjustment reasons, actor IDs, hidden tests, and other students are never exposed. Teacher/export DTOs never include hidden test inputs, expected outputs, hidden result stdout/stderr, or internal adjustment reasons.
- Phase 6 authorization is enforced server-side on every route and service: admin endpoints require `SUPER_ADMIN`; teachers can read only their active lab's leaderboard/reports (plus college leaderboard where allowed) and cross-lab IDs return `404`; students can read only college, their own department, and actively enrolled labs' leaderboards, and reports/admin/teacher data are denied. Notifications are always scoped to the authenticated user (`userId`) and foreign or malformed IDs return `404`; notification mutations require same-origin headers. Search queries are role-scoped at the database query level and never select hidden tests, draft content, or out-of-scope records. Leaderboard weights updates and manual rebuilds require admin authorization, same-origin/JSON checks, Zod validation, and audit entries (`LEADERBOARD_WEIGHTS_UPDATED`, `LEADERBOARDS_REBUILT`); every report export is audited (`ADMIN_REPORT_EXPORTED`, `TEACHER_REPORT_EXPORTED`, `LAB_PERFORMANCE_EXPORTED`, `ASSIGNMENT_RESULTS_EXPORTED`) and CSV cells are formula-injection neutralized with a UTF-8 BOM.
- Phase 7 adds: per-request nonce CSP with `'strict-dynamic'`, strict API CSP, static security headers/HSTS, production environment validation (HTTPS URL, strong secrets/Judge0 token/DB password), secure cookies derived from HTTPS, hardened client-IP resolution preferring proxy-overwritten `X-Real-IP` (else last `X-Forwarded-For` entry), and Caddy forwarding-header overwrite. The security audit suite covers hidden-test sentinel redaction, IDOR/cross-role matrix, mutation-wrapper CSRF/JSON guards, literal XSS storage/notification-link rejection, and proxy-header spoofing. Root overrides `dompurify@3.5.2`, `deepmerge-ts@8.0.3`, and `effect@3.22.6` resolved the monaco/DOMPurify and Prisma CLI advisories; `npm audit` reports **0 vulnerabilities** on 2026-12-26. The residual compatibility risk of forcing transitive Prisma tooling versions is documented in [`docs/security.md`](docs/security.md). Runtime checks on Docker Desktop/WSL2 confirmed HTTPS/secure cookies/header overwrite and Judge0 auth/config/network isolation with secret-free startup logs, but real Judge0 sandbox/five-language verification and native Linux deployment remain blocked; the security checklist is **not** claimed complete until those are executed.
- `NEXTAUTH_SECRET`, database credentials, seed passwords, `JUDGE0_AUTH_TOKEN`, submission source code, and hidden test content are excluded from logs, Git via `.gitignore`, and Docker build context via `.dockerignore`.

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — approved architecture and RBAC/deployment decisions, with Phase 5 grading/evaluation, Phase 6 leaderboard/analytics/notification/search/report, and Phase 7 security/deployment details
- [`docs/database.md`](docs/database.md) — schema design, constraints/indexes through Phase 7 (including the measured `Submission_submittedAt_id_idx`), data lifecycle, and seed strategy
- [`docs/roadmap.md`](docs/roadmap.md) — phase plan; Phase 1–7 verification summaries and honest blocked/remaining Phase 7 acceptance criteria
- [`docs/docker-verification.md`](docs/docker-verification.md) — Docker/Compose and live Judge0 CE deployment verification runbook (historical Phase 4 Windows 11 + WSL2 record; Phase 7 static validation, 2026-12-26 Docker Desktop/WSL2 runtime evidence for base/prod stacks, Caddy HTTPS, smoke and backup/restore, Judge0 auth/isolation, and the WSL2 Isolate/Judge0 `/workers` blockers with native-Linux checklist)
- [`docs/production-operations.md`](docs/production-operations.md) — production deployment topology, TLS/Caddy, environment/secrets, daily PostgreSQL backup/retention/restore drill (local and Docker/Compose mode), upgrades, monitoring, and incident response
- [`docs/security.md`](docs/security.md) — Phase 7 security controls, audit evidence (0 vulnerabilities via verified overrides), residual compatibility risk, Judge0 startup-secret fix, and remaining native-Linux/Judge0 verification gaps
- [`docs/performance.md`](docs/performance.md) — index/query-plan review evidence, analytics/leaderboard optimizations, dashboard/API load test, and queue load test
- [`docs/accessibility.md`](docs/accessibility.md) — WCAG 2.1 AA improvements, automated axe/keyboard/reduced-motion/responsive QA, and limitations
