# College Code Hub

A lab-centric coding and laboratory management platform for colleges, built with Next.js App Router, TypeScript, PostgreSQL, Prisma, Redis, Auth.js, and Argon2id.

**Current status:** Phases 1–6 are implemented. Phases 1–4 are accepted, Phase 5 (Teacher Submission Review, Grading & Student Evaluation) was verified locally on 2026-12-23, and Phase 6 (Leaderboards, Analytics, Notifications, Search, and Reports) is implemented and verified locally on 2026-12-24. Live Docker/Compose execution and Judge0 CE runtime validation remain pending on a native Linux Docker host; the partial Windows 11 + WSL2 result and WSL2 Isolate blocker are recorded in [`docs/docker-verification.md`](docs/docker-verification.md). Phase 7 has not started. See [`docs/roadmap.md`](docs/roadmap.md) for the phase plan.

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
- **Analytics and exports:** live counts for accounts, academics, labs, enrollments, announcements, department summaries, and lab utilization; CSV exports for students, teachers, and labs with spreadsheet formula-injection neutralization. Admin submission analytics remains an explicit `available: false` placeholder pending the analytics phase; no synthetic metrics are displayed.
- **Audit and security:** every `/admin/*` page and `/api/v1/admin/*` endpoint requires server-side `SUPER_ADMIN` authorization; mutations enforce same-origin and JSON checks and write audit entries; a read-only audit log page supports search, filters, pagination, and metadata inspection.

## Phase 3 overview

- **Teacher workspace:** live dashboard with the assigned lab, active students, published/open assignments, question-bank counts, and upcoming deadlines; read-only lab overview, student roster with filters, student detail, and a submissions readiness page that explicitly marks submission review and grading unavailable until Phases 4–5.
- **Assignment management:** create/edit draft assignments with start/deadline, instructions, late policy, and batch targeting; add, update, remove, and reorder questions; publish (validating questions, future deadline, starter templates, visible/hidden tests, and limits), unpublish/archive, and delete drafts. Published/archived assignments, published or archived problems, and problems used in published assignments are locked for teachers.
- **Question Bank:** lab-scoped coding problems with title, description, input/output format, constraints, Easy/Medium/Hard difficulty, starter templates for Python/C/C++/Java/JavaScript, visible and hidden test cases, ordering, and execution time/memory limits. Problem status transitions enforce readiness, and problems attached to active (draft or published) assignments cannot be archived or deleted by teachers.
- **Scoping and security:** teacher lab ownership is always resolved from the active `TeacherLabAssignment` (never client-supplied `labId`); cross-lab resources return 404 and missing active labs return 403 `NO_ACTIVE_LAB`; mutations enforce same-origin and JSON checks, Zod validation, and audit logging.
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
| Editor | Monaco Editor (`@monaco-editor/react`) |
| Validation | Zod 4, react-hook-form |

## Prerequisites

- Node.js 24 and npm (versions pinned by `.nvmrc` and `package-lock.json`)
- Docker Desktop/Engine (recommended: provides PostgreSQL, Redis, Judge0 CE, and the worker), **or** a local PostgreSQL 17 server, a Redis 5+ server (Redis 7 recommended for BullMQ), and a reachable Judge0 CE instance

## Quick start (Docker development services + host Next.js)

1. Create the environment file and replace secrets:

   ```bash
   cp .env.example .env
   # PowerShell: Copy-Item .env.example .env
   ```

   Edit `.env` and set at least `NEXTAUTH_SECRET` (32+ characters), `SEED_ADMIN_PASSWORD`, and `SEED_DEMO_PASSWORD`. For the full Compose stack also set `JUDGE0_AUTH_TOKEN`, `JUDGE0_POSTGRES_PASSWORD`, and `JUDGE0_REDIS_PASSWORD`. Generate a secret with:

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

To execute submissions locally outside Compose, run `npm run worker` (loads `.env`; against Redis 5+ and a reachable Judge0 CE instance using `JUDGE0_URL`/`JUDGE0_AUTH_TOKEN`). For a self-contained stack including Judge0 CE and the worker, use `docker compose up -d --build` (see [Docker](#docker)).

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
| `NEXTAUTH_URL` | Yes | Public application URL, e.g. `http://localhost:3000` |
| `NEXTAUTH_SECRET` | Yes | At least 32 characters; generate a random value |
| `SESSION_MAX_AGE_SECONDS` | No | JWT session lifetime, default `28800` (8 hours; min 300, max 604800) |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, or `error` (default `info`) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_NAME` | Seed | Super Admin identity created by the seed |
| `SEED_ADMIN_PASSWORD` / `SEED_DEMO_PASSWORD` | Seed | Must satisfy the password policy (12+ chars, upper, lower, number, symbol) |
| `ALLOW_PRODUCTION_SEED` | Production seed only | Must be `"true"` to allow the development seed with `NODE_ENV=production` |
| `LOCAL_DB_PORT` | No | Port for the embedded PostgreSQL fallback (default `5433`) |
| `SMOKE_BASE_URL` | Smoke test only | Overrides the server URL used by `npm run smoke` |
| `SMOKE_LIVE_EXECUTION` | Smoke test only | Set to `"true"` to poll live Run submissions through Judge0 for all five languages (requires the worker and Judge0 CE) |
| `JUDGE0_URL` | Worker | Judge0 CE base URL, default `http://localhost:2358` (Compose worker uses `http://judge0-server:2358`) |
| `JUDGE0_AUTH_TOKEN` | Compose / Judge0 | Judge0 `X-Auth-Token` authentication token; required by the Compose stack and passed to Judge0 as `AUTHN_TOKEN` |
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
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose | Database credentials for Compose services; URL-encode reserved characters in the password |
| `POSTGRES_PORT` / `REDIS_PORT` | Compose dev | Host port mappings in `docker-compose.dev.yml` |
| `APP_PORT` | Compose | Host port for the web container in `docker-compose.yml` (default `3000`) |

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start Next.js development server |
| `npm run worker` | Start the BullMQ judge worker locally (loads `.env` via `tsx -r dotenv/config`) |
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

- **Unit tests** (`tests/unit`): 24 files / 222 tests. Argon2id hashing/verification/rehash detection, validation schemas (including Phase 2 admin payloads and query filters, Phase 3 teaching/assignment/problem payloads, Phase 4 submission/workspace payloads, Phase 5 grading/gradebook/export schemas, and Phase 6 leaderboard/notification/search/report schemas), role/callback/redirect rules, session validity logic, rate limiter stores (including Lua script parsing and fallback), API errors/CSRF/content-type/request-body helpers, admin, teacher, student, and shared user API route auth/CSRF wrappers, Phase 3 scope/readiness/lock/override helpers, Phase 4 Judge0 client request/limit/verdict mapping, Phase 5 grading helpers (late policy, floor penalty, auto scores, percentages, grade status finalization) and PDF generator/wrapping/pagination, Phase 6 leaderboard formula/scoring/timezone period windows/streak/ranking tie-breakers, notification reminder tiers and link validation, query parsing, CSV escaping/formula neutralization, and formatting helpers.
- **Integration tests** (`tests/integration`): 28 passed / 1 skipped files (29), 127 passed / 2 skipped tests (129) against PostgreSQL. Database constraints (partial unique indexes, checks, lower-email uniqueness, Phase 4 submission/progress constraints, Phase 5 grade/adjustment constraints, Phase 6 leaderboard/notification checks and uniqueness), credential authentication/lockout/rate limiting/rehash/audit, password change and admin reset with `sessionVersion` invalidation, Phase 2 admin reference data, student/teacher management, lab lifecycle and one-teacher/one-lab enforcement, enrollments/schedules, announcements/settings/audit logs/analytics/CSV exports, Phase 3 problem and assignment lifecycle, publish readiness, teacher lock and override guards, audited super-admin overrides, test-case/question reordering, teacher workspace/roster/student detail, student assignment targeting and hidden-test filtering, Phase 4 student dashboard/problem/assignment/lab data scoping, submission creation/permissions/rate limiting/source limits, Judge0 worker idempotency/retries/stuck-submission recovery/progress updates/hidden-result redaction, student submission API auth/CSRF/queue-unavailable behavior, route-level API authorization/JSON checks, idempotent seeding, and live Redis rate limiting. Phase 5 adds automatic grading/late policy, advisory-lock idempotency, worker verdict recalculation, audited manual adjustments/feedback/finalization and super-admin overrides, grading mutation rate limits, assignment policy/question recalc and graded-question protection, teacher submission redaction/filtering/sorting/scoping, gradebook with not-submitted students, student own-record privacy and `REVIEWED` gating, DB-backed teacher analytics, CSV/PDF exports with cross-lab denial, and grading route authentication/role/lab/CSRF/validation coverage. Phase 6 adds leaderboard score/rank/snapshot recalculation, period/timezone boundaries, scope resolution and cross-scope denial, cache invalidation/staleness refresh, weights audit/rebuild, notification list/unread/read-all/ownership, announcement fan-out and 24h/1h deadline reminder deduplication, role-scoped search with hidden/draft/out-of-scope exclusion, admin and teacher CSV/PDF reports with filename/BOM/PDF-header/audit/404 assertions, and Phase 6 API authentication/role/CSRF/validation coverage. Tests run sequentially, apply migrations to the test database, truncate application tables between tests, and refuse to run unless the database name contains `test`. The live Redis rate-limit suite skips itself if Redis is unreachable; Phase 4 queue/worker tests inject fake queue and Judge0 clients. An opt-in live Redis 5+/BullMQ suite (`tests/integration/bullmq-live.test.ts`, enabled with `LIVE_BULLMQ_REDIS_URL` and `REDIS_URL` pointing at Redis 5+) is skipped in the default suite (1 skipped file / 2 skipped tests) and verifies real queue `jobId` deduplication, Worker retries with backoff, the actual `src/worker/index.ts` entrypoint, the HTTP Judge0 client contract against a local mock HTTP server, Run/Submit persistence, hidden-output redaction, and stale submission sweeping; the mock server is not live Judge0 CE.
- **Smoke test** (`scripts/smoke-test.ts`): run `npm run build && npm run start` in one terminal, then `npm run smoke` in another (or set `SMOKE_BASE_URL` if the server is elsewhere). It verifies health, public/protected redirects, login/logout for all roles, cross-role page/API denials (including teacher/student denials from admin management APIs), Phase 2 admin pages and live data, analytics, CSV exports, Phase 3 admin and teacher pages, live teacher assignment/problem APIs, problem and assignment creation/publish, teacher lock and override guards, audited super-admin overrides, student assignment visibility with hidden-test filtering, Phase 4 student dashboard/problems/assignments/labs/submissions pages and APIs, workspace rendering, hidden-test leakage checks, Run/Submit CSRF/content-type/validation/404 guards, queue-unavailable fallback, Phase 5 teacher submission review/gradebook/analytics/export flows, admin grade inspection and audited finalized-mark override, student private evaluation pages/APIs with hidden-test and internal-note redaction, Phase 6 admin/teacher/student leaderboard pages and APIs with cross-scope 404s, weights update and rebuild audits, admin and teacher CSV/PDF reports, role-scoped search with hidden/draft/out-of-scope exclusion, notification unread/read/read-all/ownership flows and CSRF guards, shared `/notifications` and `/search` pages, CSRF cookie handling with a cookie jar, audited department create/update/delete, admin reset, forced password change, and session invalidation (currently **43 checks**). With `SMOKE_LIVE_EXECUTION=true` and a running worker + Judge0 CE it also executes a real Run in Python, C, C++, Java, and JavaScript and polls each to `ACCEPTED`. It creates and removes one throwaway student account, one throwaway department, throwaway Phase 3 assignments/problems, Phase 5 submissions/results/grades/adjustments, Phase 6 notifications/leaderboard snapshot changes/weight setting changes/report and leaderboard audit rows, and rate-limit keys, and requires the seeded admin and demo credentials in `.env`.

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
cp .env.example .env   # set NEXTAUTH_SECRET, JUDGE0_AUTH_TOKEN, Judge0 DB/Redis passwords, and other values
docker compose up -d --build
docker compose ps
docker compose logs -f web
docker compose logs -f worker judge0-server
```

Optional demo seed inside the Compose network (development bootstrap only):

```bash
docker compose run --rm -e NODE_ENV=development migrate npm run db:seed
```

The `migrate` service uses the builder image (with Prisma CLI and seed tooling); `web` runs the minimal Next.js standalone output as a non-root user, and `worker` runs `src/worker/index.ts` as a non-root user. PostgreSQL, Redis, the worker, and all Judge0 CE services are not published to the host in `docker-compose.yml`; only the web app is published on `APP_PORT` (default 3000). The web container health check calls `/api/v1/health`. Judge0 CE runs in privileged containers because its `isolate` sandbox requires them, uses its own database and password-protected Redis, has network access disabled for submissions, is reachable only over the internal Compose network at `http://judge0-server:2358` with `X-Auth-Token` authentication, and has its maximum CPU/wall/memory limits aligned with the application's validation bounds (`MAX_CPU_TIME_LIMIT=30`, `MAX_WALL_TIME_LIMIT=60`, `MAX_MEMORY_LIMIT=1048576`). Judge0 telemetry is disabled.

> Note: Docker execution was unavailable during Phase 1–4 development, so Compose files and Dockerfiles were YAML/syntax-checked, cross-checked against upstream Judge0 CE `v1.13.1` source, and standalone output was smoke-tested outside the repo. A partial Windows 11 + WSL2 Docker Desktop run on 2026-12-22 (recorded in [`docs/docker-verification.md`](docs/docker-verification.md)) built the application images and verified the application tier (PostgreSQL, Redis, migrations, seed, web, worker), network isolation, Judge0 authentication/configuration/language IDs, and `enable_network` rejection. Live Isolate execution is blocked on WSL2 (cgroup/`/box` behavior), so full Compose validation and real five-language Judge0 CE execution still need a native Linux Docker host. The default local Redis listener (port 6379) is 3.0.504, below BullMQ's Redis 5+ requirement, so the default test and smoke paths use injected fakes and the `503 SUBMISSION_QUEUE_UNAVAILABLE` fallback. A temporary Redis 7.4.11 instance (port 6380) was used separately with `LIVE_BULLMQ_REDIS_URL`/`REDIS_URL` to verify real BullMQ deduplication, retries/backoff, the actual worker entrypoint, and the HTTP Judge0 contract against a local mock server (full integration suite at that time: 21 files / 91 tests); that verifies Redis/BullMQ only, not Judge0 CE. Note also that Judge0 CE 1.13.1 reports cgroup OOM kills as Runtime Error (status 12) with no distinct memory-exceeded status.

See [`docs/docker-verification.md`](docs/docker-verification.md) for the step-by-step deployment and verification runbook. It records partial execution on Windows 11 + WSL2 (application-tier images/services, migrations, seed, network isolation, Judge0 authentication/configuration/language IDs, and `enable_network` rejection passed; live Isolate execution is blocked there by cgroup/`/box` behavior), so full Compose validation and live Judge0 CE five-language execution still require a native Linux Docker host.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with PostgreSQL 17 and Redis 7 service containers. It runs `npm ci`, Prisma validate/generate, `prisma migrate deploy` + seed, lint, typecheck, unit and integration tests, production build, and finally resets/reseeds the test database and runs the smoke test against the production server.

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
- `NEXTAUTH_SECRET`, database credentials, seed passwords, `JUDGE0_AUTH_TOKEN`, submission source code, and hidden test content are excluded from logs, Git via `.gitignore`, and Docker build context via `.dockerignore`.

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — approved architecture and RBAC/deployment decisions, with Phase 5 grading/evaluation and Phase 6 leaderboard/analytics/notification/search/report details
- [`docs/database.md`](docs/database.md) — schema design and implementation status through Phase 6
- [`docs/roadmap.md`](docs/roadmap.md) — phase plan; Phase 1–6 verification summaries and Phase 7 gate
- [`docs/docker-verification.md`](docs/docker-verification.md) — Docker/Compose and live Judge0 CE deployment verification runbook (partially executed; live Judge0 CE execution pending a native Linux Docker host)
