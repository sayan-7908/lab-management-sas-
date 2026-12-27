# College Code Hub — Architecture Proposal

> Status: **approved (Phase 0 complete)**. Phases 1–6 are implemented and verified locally (Phases 1–4 accepted; Phase 5 verified 2026-12-23; Phase 6 verified 2026-12-24). Phase 7 (Production Readiness) is implemented and verified locally plus partially at runtime on Docker Desktop/WSL2 on 2026-12-26, but is **not marked complete**: native Linux Docker Engine deployment and real Judge0 CE sandbox/five-language/resource-limit validation remain blocked (Docker Desktop/WSL2 base/prod-stack runtime, Caddy localhost HTTPS/secure-cookie/header-overwrite, Docker-mode smoke/backup-restore passed, but Judge0 Isolate fails on WSL2 cgroup/`/box` with `13 Internal Error`; see [`docs/docker-verification.md`](docker-verification.md)). The dependency audit is resolved (`npm audit` 0 vulnerabilities via verified overrides; residual upgrade risk documented in [`docs/security.md`](security.md)). See [`docs/security.md`](security.md), [`docs/performance.md`](performance.md), [`docs/accessibility.md`](accessibility.md), [`docs/production-operations.md`](production-operations.md), and `docs/roadmap.md`.

## 1. Executive Summary

College Code Hub will be a full-stack, lab-centric coding and laboratory management platform for students, teachers, and a super admin. The implementation will use:

- **Next.js App Router + TypeScript** for the web application and REST API.
- **PostgreSQL + Prisma** as the source of truth.
- **Auth.js (Credentials) + Argon2id + RBAC** for authentication and authorization.
- **Redis + BullMQ** for rate limits, caching, and background jobs.
- **Judge0 CE** in an isolated Docker network for all code execution.
- **Monaco Editor** for the LeetCode-style coding workspace.
- **Tailwind CSS + shadcn/ui + Lucide + Recharts** for a responsive, original design.

The most important invariants are:

1. A physical lab has exactly **one primary teacher**, and a teacher can be primary for **one or more labs**.
2. Departments, batches, semesters, and labs are independent entities.
3. Teachers only access the lab currently selected from their actively assigned labs, and its students.
4. Students only access their own submissions, their enrolled labs, and permitted assignments.
5. Hidden test cases are never sent to the browser.
6. Student code is never executed on the application server.
7. Every dashboard number comes from the database, never from hard-coded UI values.

The application will be delivered in the phases described in `docs/roadmap.md`.

---

## 2. Key Technical Decisions

| Concern | Decision | Reason |
|---|---|---|
| Application architecture | Next.js App Router monolith with a separate worker process | Keeps deployment simple while isolating code execution and background work |
| API style | REST route handlers under `/api/v1` | Explicit contracts, testability, and compatibility with future clients |
| ORM | Prisma | Typed queries, migrations, safe parameterization |
| Authentication | Auth.js Credentials provider + short-lived JWT session | Mature integration with Next.js; role and status checks remain server-side |
| Password hashing | Argon2id | Current recommended password hashing algorithm |
| Authorization | Role checks plus resource policies | Roles alone are not enough; lab/student ownership must be checked per request |
| Validation | Zod schemas shared by forms and API handlers | One validation contract for client and server |
| UI | Tailwind CSS + shadcn/ui + Lucide + Recharts | Accessible, composable, consistent design system |
| Editor | Monaco Editor via a client-only component | Required LeetCode-like coding experience |
| Queue/cache | Redis + BullMQ | Reliable asynchronous judging and reminders |
| Code execution | Judge0 CE on an internal Docker network | Never execute untrusted code in the web process |
| Reports | CSV streaming and server-generated PDF | No browser-only exports and no accidental PII exposure |
| Testing | Vitest (unit/integration) + HTTP smoke test in Phase 1; Testing Library and Playwright as UI/E2E coverage grows | Unit, integration, and end-to-end coverage |
| Runtime | Active Node.js LTS, pinned in `.nvmrc` and Docker | Reproducible builds |
| Package manager | npm with a committed `package-lock.json` | Deterministic installs; bundled with Node.js |

### Deployment assumption

Judge0 requires a Docker-capable host. The recommended production target is a single Linux VM or a Docker host running:

- `web` (Next.js)
- `worker` (BullMQ worker)
- `postgres`
- `redis`
- Judge0 CE services (`server`, `worker`, its database, and its Redis)
- Caddy or Nginx for TLS and reverse proxying

The deployment target is confirmed as **Docker Compose on a single Linux/Docker host**. `docker-compose.yml` provides `web`, `worker`, `postgres`, `redis`, a one-shot `migrate` service, and the isolated Judge0 CE tier (`judge0-server`, `judge0-worker`, `judge0-db`, `judge0-redis`); `docker-compose.dev.yml` provides PostgreSQL and Redis development services. In the base stack only `web` is published, and only on loopback (`127.0.0.1:${APP_PORT:-3000}`); the worker and Judge0 CE are internal-only. Phase 7 adds `docker-compose.prod.yml` + `docker/Caddyfile`, which run Caddy on ports 80/443 for TLS termination and remove `web`'s host port so only the reverse proxy is reachable externally (requires Docker Compose v2.24.4+ for `ports: !override`). The web app must **not** be deployed to a Vercel-only environment unless Judge0 is hosted separately on a Docker-capable server. [`docs/docker-verification.md`](docker-verification.md) contains the historical deployment/verification runbook and partial Windows 11 + WSL2 record; [`docs/production-operations.md`](production-operations.md) covers the Phase 7 production topology, TLS overlay, backups/restore, upgrades, monitoring, and incident response. Static Compose config validation passed for both the base stack and production overlay on 2026-12-25 and 2026-12-26. On 2026-12-26, runtime verification on Windows 11 + Docker Desktop/WSL2 (not native Linux) confirmed clean `web`/`migrate`/`worker` image builds, base stack healthchecks, production Caddy localhost HTTPS/redirect/HSTS/nonce-CSP/secure cookies/header overwrite, Judge0 auth/config/network isolation, Docker-mode smoke (43 checks), and Docker-mode backup/restore; native Linux deployment, public-DNS/ACME TLS, and real Judge0 CE Isolate execution remain blocked and must be performed on a native Linux Docker host.

---

## 3. System Architecture

```mermaid
flowchart TB
    subgraph Client["Browser"]
        UI["Next.js RSC pages<br/>React client islands<br/>Monaco + Recharts"]
    end

    subgraph App["Application tier"]
        WEB["Next.js web + REST API<br/>Auth, RBAC, validation, services"]
        WORKER["BullMQ worker<br/>Judging, grading, reminders, snapshots"]
    end

    subgraph Data["Data tier"]
        PG[("PostgreSQL<br/>source of truth")]
        REDIS[("Redis<br/>queues, rate limits, cache")]
    end

    subgraph Sandbox["Isolated execution tier"]
        J0["Judge0 CE API"]
        ISO["isolate workers<br/>no public ingress"]
    end

    UI -->|HTTPS| WEB
    WEB -->|Prisma| PG
    WEB -->|enqueue + cache| REDIS
    REDIS -->|jobs| WORKER
    WORKER -->|Prisma| PG
    WORKER -->|cache + queues| REDIS
    WORKER -->|internal API only| J0
    J0 --> ISO
    WEB -. "never executes code" .-> J0
```

### Runtime responsibilities

**Web process**

- Authentication and session validation.
- Route-level and resource-level authorization.
- REST API handlers and server-rendered pages.
- Form validation, filtering, pagination, and DTO serialization.
- Creating submissions and enqueueing judge jobs.
- Serving reports and exports with access checks.
- No code compilation or execution.

**Worker process**

- Consuming submission jobs and calling Judge0.
- Persisting test results and updating progress.
- Recalculating assignment grades and leaderboard snapshots.
- Deadline reminder jobs and notification fan-out.
- Retrying transient Judge0/network failures.
- Running on a separate container with no public ports.

**PostgreSQL**

- Canonical data for users, labs, enrollments, assignments, problems, submissions, grades, notifications, and audit logs.
- ACID transactions for lab/teacher assignment and grading adjustments.

**Redis**

- BullMQ queues.
- Sliding-window rate limits.
- Short-lived caches for analytics and leaderboard snapshots.
- Never the sole source of truth for academic data.

**Judge0 CE**

- Runs only on the internal network.
- Receives requests from the worker, not the browser.
- Executes code with CPU, wall-clock, memory, process, and file-size limits.
- Network access disabled for submitted code.

### Request flows

**Authenticated read**

1. Browser requests an RSC page.
2. Server reads the session and loads the current user from PostgreSQL.
3. The page calls a domain service.
4. The service applies resource-scope filters.
5. The RSC renders data; private responses are marked no-store.

**Authenticated mutation**

1. Client submits JSON to a `/api/v1` route.
2. The route checks the session, user status, CSRF/origin, rate limit, and Zod schema.
3. The service performs an authorization policy check and writes inside a transaction.
4. Sensitive actions write an audit log.
5. A typed success or error envelope is returned.

**Code run/submission (implemented in Phase 4)**

1. Student clicks Run or Submit in the Monaco workspace.
2. The API route wrapper checks session/role and same-origin + JSON; the submission service validates source/custom-input sizes, checks problem/assignment access and assignment windows, enforces per-user Run/Submit rate limits, and creates a `Submission` row with status `PENDING` (run-only for Run).
3. The service enqueues a BullMQ job containing only the submission ID, with `jobId: submissionId` for deduplication; enqueue failure marks the row `SYSTEM_ERROR` and returns `503 SUBMISSION_QUEUE_UNAVAILABLE`.
4. The separate worker claims the job idempotently (`PENDING → RUNNING` with `startedAt`), loads tests server-side, and calls Judge0 CE over the internal network with bounded execution/output limits.
5. The worker stores redacted `SubmissionResult` rows, the final verdict, and metadata; it updates `StudentProgress` only for graded (non-run-only) submissions, keeping `SOLVED` once accepted. For non-run-only assignment submissions, the same transaction also recalculates the student's `AssignmentGrade`/`QuestionGrade` rows (preserving finalized `REVIEWED` grades unless an audited override applies).
6. Transient failures retry with exponential backoff and reset state from `RUNNING` back to `PENDING`; stale `RUNNING` rows are swept to `SYSTEM_ERROR`.
7. The client polls the student submission detail endpoint until a terminal status is reached.

**Manual grading, finalization, and override (implemented in Phase 5)**

1. An authorized teacher or super-admin grading API route checks session/user status, role, same-origin/JSON, per-actor rate limit, Zod validation, and UUID params.
2. The service resolves teacher lab scope from the active `TeacherLabAssignment` (or global super-admin scope), verifies the assignment and student enrollment/targeting, and validates marks against the assignment/question maximum.
3. Inside one PostgreSQL transaction, the service recalculates automatic credit, appends a `MarksAdjustment` row for mark changes, updates feedback/status/finalization fields, and writes an `AuditLog` entry with previous/updated marks, reason, override reason (when applicable), actor, and timestamp.
4. Finalization sets `REVIEWED`, `gradedById`, and `finalizedAt`. Teacher changes to a `REVIEWED` grade fail with `409 GRADE_FINALIZED`; only audited Super Admin overrides with `overrideReason` may modify or recalculate finalized grades (`GRADE_OVERRIDE_*` audit actions).
5. Student evaluation reads return only the student's own grade for a published, targeted assignment; marks, per-question scores, and feedback stay hidden until `REVIEWED`, and internal adjustment reasons/actor IDs are never projected.

**Deadline reminders and announcement fan-out (implemented in Phase 6)**

1. The worker runs a periodic notification dispatch job (`NOTIFICATION_JOB_INTERVAL_MS`, default 60 seconds; also once at startup) with an overlap guard.
2. It fans out live announcements to active targeted users with a unique per-announcement+user dedupe key (announcement create/update also fans out inside the same transaction).
3. For published assignments due within 24 hours, it finds active enrolled, batch-targeted students who have not completed every assignment question and inserts deduplicated 24-hour and 1-hour in-app `DEADLINE` notifications. A failed/retried or repeated job inserts nothing twice thanks to the unique `Notification.dedupeKey`.

---

## 4. Lab-Centric Domain Model

A **department** is academic. A **lab** is physical. They are not the same entity.

- Students have a department, current semester, and batch.
- Labs have a code, room, capacity, status, and schedule.
- Students are enrolled in labs independently through `LabEnrollment`.
- A lab can serve batches from different departments.
- A batch can be linked to a lab through `LabBatch`; this creates or updates student enrollments.
- A student may be enrolled in more than one lab, but each assignment is owned by exactly one lab.

### One teacher per lab; multiple labs per teacher

`TeacherLabAssignment` is the canonical link between a teacher and a lab:

- A PostgreSQL partial unique index enforces at most one active assignment per lab. The former at-most-one-active-assignment-per-teacher index was dropped by migration `20261227000000_allow_multiple_labs_per_teacher`, so a teacher may be responsible for multiple active labs.
- A lab in `ACTIVE` status must have exactly one active teacher assignment. This is enforced transactionally when a lab is activated and covered by integration tests.
- A lab can exist in `DRAFT` while the super admin is setting it up, but it is not visible to students or usable for assignments.
- Changing a lab teacher closes that lab's old assignment (`unassignedAt`) and creates a new one in one transaction; the teachers' other active lab assignments are unaffected.
- Teacher lab access is derived from active assignments plus the validated selected-lab cookie (`cch_teacher_lab`). The cookie is only a selection hint, set through the teacher-authenticated, same-origin `/api/v1/teacher/lab-context` endpoint; it is validated against active assignments on every request, stale values fall back deterministically (`assignedAt desc`, `lab.code asc`, `id asc`), and client-supplied `labId` values never grant access. The switcher lists only the teacher's actively assigned labs.

### Assignment ownership

Every assignment has:

- `labId` — the lab that owns it.
- `createdById` — the user who created it.
- Optional batch targeting through `AssignmentBatch`.

Teachers can manage assignments for their selected assigned lab only; cross-lab IDs return 404. Super admins can manage any lab and can override/extend assignments. All overrides are audited.

Phase 3 implementation details:

- Service modules live under `src/server/services/teaching/` (`shared.ts` for scope resolution, audit logging, readiness/locks, and overrides; `problems.ts`; `assignments.ts`; `workspace.ts`) plus `src/server/services/student/assignments.ts`.
- Teacher mutations never accept a client-supplied `labId`; the owning lab is resolved from the active `TeacherLabAssignment`. Cross-lab resources return `404`, and teachers without an active lab receive `403 NO_ACTIVE_LAB`.
- Assignment and problem publication require readiness checks (assignment question present, future deadline, starter template, visible and hidden tests, valid execution limits). Once published, assignments are immutable to teachers; problems and test cases are immutable once the problem is published/archived or used in a published assignment; archived content is read-only. Draft assignment and draft unused problem deletion is allowed; otherwise archive is used.
- Super-admin overrides of locked content require a recorded `overrideReason` and write audit entries such as `ASSIGNMENT_OVERRIDE_UPDATED`, `PROBLEM_OVERRIDE_UPDATED`, and question/test-case override actions. Teacher requests carrying an override reason are rejected.
- Student assignment endpoints restrict results to published assignments in labs with active enrollment and matching batch targeting (empty targeting means the whole lab). Hidden test cases are filtered at the query level and only a hidden-test count is exposed.
- Phase 3 pages for submissions and grading explicitly reported those workflows as unavailable until Phases 4–5; no synthetic counts are displayed. Phase 4 preserved those teacher placeholders and added the student workspace and submission engine; Phase 5 replaces the teacher placeholders with real lab-scoped submission review, gradebook, analytics, and export pages/APIs.

Phase 4 implementation details:

- Student-facing pages and APIs live under `src/app/(student)/student/` and `src/app/api/v1/student/` (`dashboard`, `problems`, `problems/[slug]`, `assignments`, `assignments/[assignmentId]`, `labs`, `submissions`, `submissions/[id]`, plus `/api/v1/student/run` and `/api/v1/student/submissions`). All data is queried from PostgreSQL and scoped to the authenticated student's active lab enrollments and batch-targeted published assignments.
- Student services are split across `src/server/services/student/access.ts` (problem/assignment/submission authorization), `workspace.ts` (dashboard, problem list/detail, labs, assignments), and `submissions.ts` (run/submit creation, listing, detail, redaction, rate limits). Routes use the shared `src/server/api/student-route.ts` guard (session + role + CSRF/JSON) and never call Judge0 or execute code.
- Problem and workspace queries filter hidden tests at the Prisma query level and expose only `hiddenTestCount`. Hidden `SubmissionResult` rows never store stdout/stderr; student submission DTOs expose hidden results only as order, verdict, execution time, and memory. `SYSTEM_ERROR` hides internal details. Students can access only their own submissions.
- The submission queue is `src/server/queue/submissions.ts` (BullMQ, payload `{ submissionId }`, `jobId = submissionId`, retries/backoff, enqueue timeout) using the existing Redis/BullMQ infrastructure. The standalone worker (`src/worker/index.ts`, `src/worker/jobs/judge-submission.ts`) claims jobs with a conditional `PENDING → RUNNING` update, executes via `src/server/judge0/client.ts`, persists results and `StudentProgress`, retries transient errors, and periodically reaps stale `RUNNING` submissions.
- Run executes visible sample tests or one custom input and never creates/updates progress; Submit executes all visible and hidden tests and only `ACCEPTED` counts as solved in `StudentProgress`.
- Monaco Editor (`@monaco-editor/react`) powers `src/components/student/workspace.tsx` with per-language starter templates (`src/lib/languages.ts` for Python, C, C++, Java, JavaScript), server-side language IDs, polling, and responsive Problem/Code/Results tabs. On desktop the problem and editor panels are resizable via a pointer-draggable, keyboard-accessible ARIA separator (30%–70%, 5% arrow steps, Home/End bounds, double-click reset) implemented with `src/lib/workspace-split.ts`; mobile keeps the tabbed layout.
- The Phase 4 migration adds `SubmissionStatus`, `Submission` (`startedAt`, metrics, run-only custom input), `SubmissionResult`, and `StudentProgress` with SQL check constraints and indexes. Hidden-test protection, rate limits, size limits, idempotent claiming, retry reset, and stale-job recovery are covered by unit/integration tests.
- Docker Compose adds a non-root worker image (`docker/worker.Dockerfile`) and internal-only Judge0 CE 1.13.1 services with a dedicated PostgreSQL database, password-protected Redis, `X-Auth-Token` authentication, telemetry disabled, and Judge0 max limits aligned with the application's validation bounds (`MAX_CPU_TIME_LIMIT=30`, `MAX_WALL_TIME_LIMIT=60`, `MAX_MEMORY_LIMIT=1048576`). Runtime checks on Docker Desktop/WSL2 (2026-12-26) verified Judge0 auth/config/network isolation, `enable_network` rejection, and suppressed startup secret dumps, but live Isolate execution failed for all five languages (`13 Internal Error`, missing `/box/<source>`) due to WSL2 cgroup/box limits; native Linux Judge0 execution remains unverified. See `docs/roadmap.md` and `docs/docker-verification.md`.

Phase 5 implementation details:

- Teacher-facing grading services live in `src/server/services/grading/`: `teacher-submissions.ts` (lab-scoped submission lists/filter options/detail and same-student comparison), `engine.ts` (automatic question/assignment grading), `grades.ts` (gradebook, grade detail, manual adjustments, feedback, finalization, recalculation, super-admin overrides), `analytics.ts` (teacher analytics), `exports.ts` (CSV/PDF exports), and `student-grades.ts` (student evaluation projection). Shared pure rules are in `src/lib/grading.ts`; Zod contracts are in `src/lib/validations/grading.ts`; grading UI is in `src/components/grading/` (`grade-editor.tsx`, `export-file-button.tsx`).
- Routes and pages: teacher `/teacher/submissions`, `/teacher/submissions/[id]`, `/teacher/grades`, `/teacher/grades/[studentId]`, `/teacher/analytics`, `/api/v1/teacher/submissions` (+ `filter-options`, `[id]`), `/api/v1/teacher/grades` (+ `[studentId]` detail and `adjust`/`feedback`/`finalize`/`recalculate` mutations), `/api/v1/teacher/analytics`, `/api/v1/teacher/exports`; admin `/admin/grades`, `/admin/grades/[studentId]`, `/api/v1/admin/grades` (+ `[studentId]` detail/mutations); student `/student/grades`, `/student/grades/[assignmentId]`, `/api/v1/student/grades` (+ `[assignmentId]`).
- Automatic grading semantics: an accepted non-run-only submission linked to an assignment question/student earns credit. The earliest on-time accepted submission (`submittedAt <= dueAt`) is preferred; otherwise the earliest late accepted submission earns `floor(points * (100 - latePenaltyPercent) / 100)` only when `allowLateSubmission` is true. Late accepted submissions on late-disallowed assignments and all non-accepted verdicts earn zero. `AssignmentGrade.autoScore` is the sum of question `autoScore`; question `finalScore` preserves the latest question adjustment else `autoScore`; assignment `finalScore` preserves the latest assignment adjustment else the sum of question `finalScore`s. Recalculation uses a per-assignment/student PostgreSQL advisory transaction lock and upserts question grades so duplicate/concurrent recalculations are idempotent.
- Recalculation triggers: the judge worker calls `recalculateAssignmentGradeTx` in the same transaction that completes an assignment-linked graded submission; adding/updating/removing assignment questions or changing deadline/late policy triggers recalculation inside the teaching transaction; explicit recalculate actions are audited. `REVIEWED` grades are skipped by automatic recalculation and rejected for teacher mutation (`409 GRADE_FINALIZED`); only Super Admin overrides with a trimmed `overrideReason` (minimum 5 characters) may recalculate/modify finalized grades and are audited with `GRADE_OVERRIDE_*` actions. Removing an assignment question with existing `QuestionGrade` rows or submissions returns `409 QUESTION_HAS_GRADES`.
- Grade lifecycle: non-finalized automatic recalculation sets `PENDING`/`AUTO_GRADED` to `AUTO_GRADED` (or `PENDING` when no submissions exist) and preserves `NEEDS_REVIEW`; manual marks/feedback set `NEEDS_REVIEW`; finalization sets `REVIEWED`, `gradedById`, and `finalizedAt`. Manual mark/feedback/finalize/recalculate mutations require an adjustment reason (minimum 5 characters) where applicable, validate marks against assignment/question totals, enforce same-origin/JSON/Zod/UUID validation, apply per-actor action rate limits (`120` per 60 seconds by default, injectable limiter with `Retry-After` on 429), and write audit entries (`GRADE_MARKS_ADJUSTED`, `GRADE_FEEDBACK_UPDATED`, `GRADE_FINALIZED`, `GRADE_RECALCULATED`, and Super Admin override variants) with previous/updated marks, reason, overrideReason, actor, and timestamp. `MarksAdjustment` rows are append-only.
- Teacher submission review: `/api/v1/teacher/submissions` supports `kind=submissions|runs|all`, lab-scoped assignment/student/batch/status/date filters, search, sorting (`submittedAt`, `student`, `status`, `problem`), and pagination; filter options are lab-scoped. Detail responses include source code, timestamps, verdicts, permitted visible/custom-run results, attempt numbering, latest-accepted status, and optional same-student `compareId` comparison. Cross-lab resources and cross-student comparisons return `404`; hidden test inputs/outputs and hidden result stdout/stderr are never exposed; non-run-only submission top-level stdout/stderr is withheld.
- Student evaluation privacy: student grade list/detail filter to the student's own grade record for published assignments targeted to their active lab enrollment; draft, untargeted, other-lab, and foreign-student records return `404`/are omitted. Student DTOs hide marks, per-question scores, percentages, feedback, and history details until status `REVIEWED`; finalized history includes automatic and manual entries with score/previousScore/timestamp only, never internal reasons or actor IDs. Student assignment detail adds per-question completion (`ACCEPTED`/`ATTEMPTED`/`NOT_STARTED`), attempt/latest-submission metadata, and evaluation feedback when visible; dashboard adds a 14-day daily submissions/accepted activity series in the college timezone while keeping difficulty/acceptance/streak progress.
- Teacher analytics and exports: `src/server/services/grading/analytics.ts` computes DB-backed lab/assignment/batch/question metrics scoped to the active lab. Assigned students are active lab enrollments matching assignment batches (no batch targets means whole lab); completion means every assignment question has credited accepted credit; accepted rate is accepted assignment-linked non-run-only submissions over total; mark statistics are over graded students. `src/server/services/grading/exports.ts` exports `assignment-results` and `lab-performance` as CSV (UTF-8 BOM + spreadsheet formula protection via `src/lib/csv.ts`) or PDF (dependency-free Helvetica/ASCII generator `src/lib/pdf.ts`, no headless browser), audits `ASSIGNMENT_RESULTS_EXPORTED` / `LAB_PERFORMANCE_EXPORTED`, and returns `404` for cross-lab/unknown assignments. No fake analytics values are used; the Phase 2 admin analytics placeholder was replaced by live aggregates in Phase 6.

Phase 6 implementation details:

- Shared pure rules live in `src/lib/leaderboard.ts` (configurable weights with `DEFAULT_LEADERBOARD_WEIGHTS` and `normalizeLeaderboardWeights`; timezone normalization with `Asia/Kolkata` fallback; ISO-week/monthly calendar windows converted to UTC boundaries; streak/local date helpers; score formula; ranking tie-breakers; cache key prefix) and `src/lib/notifications.ts` (24h/1h deadline reminder tiers, announcement/deadline dedupe key builders, internal-link validation). Zod contracts are in `src/lib/validations/engagement.ts`; shared user API wrappers are in `src/server/api/user-route.ts`; audit labels are added in `src/lib/format.ts`.
- Services: `src/server/services/leaderboards.ts` resolves authorized scopes, computes/rebuilds snapshots under DB transactions, caches views in Redis with a 30-second TTL and dirty marker (`leaderboard:dirty:v1`), invalidates cached keys best-effort, and handles admin weight updates/rebuilds with audit logs; `src/server/services/notifications.ts` implements per-user list/unread/read/read-all, transactional announcement fan-out, scheduled due-announcement fan-out, and deduplicated 24h/1h deadline reminders; `src/server/services/search.ts` implements role-scoped queries; `src/server/services/admin/reports.ts` generates admin CSV/PDF reports; `src/server/services/grading/reports.ts` adds teacher leaderboard reports and routes to the existing Phase 5 lab-performance/assignment-results exporters.
- Leaderboard semantics: scopes are `COLLEGE` (scopeId `COLLEGE`), `DEPARTMENT` (department UUID), and `LAB` (lab UUID); periods are `ALL_TIME`, `WEEKLY` (Monday-start ISO week key `YYYY-Www`), and `MONTHLY` (`YYYY-MM`), with windows resolved in `college.timezone`. Coding points are unique solved problems per period (solved when any accepted non-run-only submission exists inside the window for that problem) at Easy 10 / Medium 25 / Hard 50 by default. Assignment points sum `round((finalScore / totalMarks) × 50)` over non-PENDING grades for assignments due in the period, capped at 500 per period by default. Consistency points are capped current streak days + capped active days in the period, 1 point/day each with 30-day caps by default. Total is the sum; acceptance rate counts accepted / all non-run-only submissions in the period. Tie-breakers: total points, hard solved, medium solved, acceptance rate, earliest last accepted submission, student ID. Weights are stored in `SystemSetting` key `leaderboard.weights` (partial updates merged over current normalized weights) and `leaderboard.weights` updates are audited (`LEADERBOARD_WEIGHTS_UPDATED`) alongside the rebuild summary; explicit rebuilds audit `LEADERBOARDS_REBUILT` (`entityType: "Leaderboard"`).
- Leaderboard snapshot/refresh lifecycle: reading a scope triggers a lazy rebuild when the snapshot is missing, dirty, or stale, and inserts/updates rows for every non-deleted student in that scope (including zero-point students) with deterministic ranks; rebuilds replace rows per `(scope, scopeId, period, periodKey)` inside transactions and invalidate Redis cache. Relevant mutations mark leaderboard state dirty/invalidate cache via hooks in submission verdict processing, grading recalculation/adjustments/finalization, assignment/problem mutations, people status/enrollment updates, lab/enrollment/schedule changes, and admin academic-setting updates. The worker runs an initial rebuild and periodic rebuilds (`LEADERBOARD_REBUILD_INTERVAL_MS`, default 300000 ms) with an overlap guard; PostgreSQL remains the source of truth.
- Authorization and pages: admin leaderboard/report pages and APIs require `SUPER_ADMIN`; teachers read their active lab leaderboard (default) or college leaderboard and lab-scoped reports only — any cross-lab `scopeId` returns `404`; students read college, own department (scopeId implicit/verified), or actively enrolled lab leaderboards, with `scope=LAB` requiring an enrolled lab UUID (missing ID is `422`, out-of-scope is `404`), and responses expose `ownEntry`, `ownStudentId`, and `entries[].isCurrentStudent` highlighting. Student views never expose another student's private submission/grade data (only public leaderboard fields). New pages: `/admin/leaderboards`, `/admin/reports`, `/teacher/leaderboard`, `/student/leaderboard`, plus shared `/notifications` and `/search` in route group `(shared)` with a layout enforcing `requireUser()` and a role-aware `DashboardShell`. `/admin/settings` hosts `LeaderboardWeightsForm` (`#leaderboard-weights`) and `/admin/leaderboards` hosts an audited admin rebuild button; `/teacher/analytics`, `/teacher/leaderboard`, `/admin/analytics`, and `/admin/reports` link to scoped CSV/PDF report endpoints. Sidebar navigation, topbar global search form, and `NotificationBell` (with initial unread count) expose these workflows; `src/proxy.ts` matcher includes `/notifications` and `/search` for optimistic auth redirects.
- Analytics: `src/server/services/admin/analytics.ts` returns live accounts/academics/labs/announcements/submissions counts plus `departmentPerformance`, `labPerformance`, 30-day `submissionTrends`, `activity.weekly`/`monthly` windows in the configured timezone, and `rankings` (college all-time/weekly/monthly views). `src/server/services/grading/analytics.ts` keeps Phase 5 lab metrics and adds 30-day `submissionTrends`, `activity.weekly`/`monthly`, and lab leaderboard snapshots (all-time/weekly/monthly, limit 25). Recharts components in `src/components/analytics/activity-charts.tsx` (line chart for submission/accepted trends, bar chart for department/lab volume) render only DB-derived series.
- Notifications: `GET /api/v1/notifications` returns `{ items, meta, unreadCount }` scoped to the authenticated user with pagination and `unreadOnly`; `GET /api/v1/notifications/unread-count` returns `{ unreadCount }`; `POST /api/v1/notifications/[id]/read` returns the notification view (`read`, `readAt`) and is idempotent; `POST /api/v1/notifications/read-all` returns `{ updated, unreadCount }`; foreign/malformed IDs return `404`. Mutations require same-origin validation (JSON content type is not required because they take no body). Announcements fan out inside the create/update transaction to active targeted users (all active users, role, department membership, or active lab enrollment/active lab teacher), skipping future/expired announcements and deduping per announcement+user. The worker notification job (`NOTIFICATION_JOB_INTERVAL_MS`, default 60000 ms, with overlap guard) fans out due announcements and scans published assignments due within 24 hours; based on the due timestamp and assignment questions, it creates 24h and 1h reminders only for active enrolled students matching batch targeting who have not completed all questions (credited question grades or accepted non-run-only submissions), deduped by kind+assignment+user. Links are internal relative paths (e.g. `/notifications`, `/student/assignments/[id]`).
- Search: `GET /api/v1/search?q=...&limit=...` (2–100 char query, limit 1–20, default 5) returns `{ query, role, total, groups }` with only non-empty groups. Admin groups: students, teachers, departments, labs, assignments, problems, announcements; teacher groups: active-lab students, lab assignments, lab problems, live announcements; student groups: targeted published assignments in actively enrolled labs, visible problems, actively enrolled labs, live announcements. Hidden tests are never selected; draft/archived/untargeted/out-of-scope records and hidden-test tokens return no results. Result hrefs are role-appropriate (`/admin/...`, `/teacher/students/[id]`, `/student/assignments/[id]`, `/student/problems/[slug]`, `/student/labs`, announcements link to `/notifications` for teacher/student and `/admin/announcements?q=...` for admin); the shared `/search` page renders grouped results.
- Reports: `GET /api/v1/admin/reports` supports `type=leaderboard|department-performance|lab-performance|analytics-summary`, `format=csv|pdf`, optional `scope`/`scopeId`/`period` (leaderboard enforces scope target resolution and returns `404` for unknown lab/department), and audits each export as `ADMIN_REPORT_EXPORTED` (`entityType: "Report"`). `GET /api/v1/teacher/reports` supports `type=leaderboard|lab-performance|assignment-results`, `format=csv|pdf`, optional `period`, and required `assignmentId` for `assignment-results`; it is lab-scoped, returns `404` for cross-lab/unknown assignments, and audits `TEACHER_REPORT_EXPORTED` for leaderboard reports or the existing Phase 5 export actions for the other types. Filenames use `leaderboard-<scope-slug>-<period>-YYYY-MM-DD.csv|pdf` for admin (lab scope uses the lab UUID in the slug) and `leaderboard-lab-<lab-code-slug>-<period>-YYYY-MM-DD.csv|pdf` for teachers; lab-performance/assignment-results follow the Phase 5 filename conventions. CSV responses include UTF-8 BOM, formula-injection protection, `nosniff`, and private no-store headers; PDFs are deterministic `%PDF-1.4` Helvetica/ASCII documents; reports never include hidden tests.
- Audit actions added in Phase 6: `LEADERBOARD_WEIGHTS_UPDATED`, `LEADERBOARDS_REBUILT`, `ADMIN_REPORT_EXPORTED`, and `TEACHER_REPORT_EXPORTED`; Phase 5 actions (`LAB_PERFORMANCE_EXPORTED`, `ASSIGNMENT_RESULTS_EXPORTED`) remain in use. All new routes are covered by unit/integration/API/smoke tests, including cross-role and cross-scope denials and hidden-content leakage checks.

---

## 5. Proposed Project Structure

```text
college-code-hub/
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts
├─ src/
│  ├─ app/
│  │  ├─ (auth)/login/page.tsx
│  │  ├─ (admin)/admin/
│  │  │  ├─ dashboard/page.tsx
│  │  │  ├─ students/page.tsx
│  │  │  ├─ teachers/page.tsx
│  │  │  ├─ departments/page.tsx
│  │  │  ├─ labs/page.tsx
│  │  │  ├─ assignments/page.tsx
│  │  │  ├─ problems/page.tsx
│  │  │  ├─ analytics/page.tsx
│  │  │  ├─ announcements/page.tsx
│  │  │  ├─ audit-logs/page.tsx
│  │  │  └─ settings/page.tsx
│  │  ├─ (teacher)/teacher/
│  │  │  ├─ dashboard/page.tsx
│  │  │  ├─ lab/page.tsx
│  │  │  ├─ students/page.tsx
│  │  │  ├─ assignments/page.tsx
│  │  │  ├─ assignments/[assignmentId]/page.tsx
│  │  │  ├─ submissions/page.tsx
│  │  │  ├─ leaderboard/page.tsx
│  │  │  └─ profile/page.tsx
│  │  ├─ (student)/student/
│  │  │  ├─ dashboard/page.tsx
│  │  │  ├─ problems/page.tsx
│  │  │  ├─ problems/[slug]/page.tsx
│  │  │  ├─ assignments/page.tsx
│  │  │  ├─ assignments/[assignmentId]/page.tsx
│  │  │  ├─ labs/page.tsx
│  │  │  ├─ leaderboard/page.tsx
│  │  │  ├─ submissions/page.tsx
│  │  │  └─ profile/page.tsx
│  │  ├─ api/
│  │  │  ├─ auth/[...nextauth]/route.ts
│  │  │  └─ v1/
│  │  │     ├─ me/route.ts
│  │  │     ├─ students/route.ts
│  │  │     ├─ teachers/route.ts
│  │  │     ├─ departments/route.ts
│  │  │     ├─ labs/route.ts
│  │  │     ├─ assignments/route.ts
│  │  │     ├─ problems/route.ts
│  │  │     ├─ submissions/route.ts
│  │  │     ├─ leaderboard/route.ts
│  │  │     ├─ notifications/route.ts
│  │  │     ├─ search/route.ts
│  │  │     ├─ reports/route.ts
│  │  │     └─ admin/...
│  │  ├─ layout.tsx
│  │  ├─ page.tsx
│  │  ├─ globals.css
│  │  ├─ error.tsx
│  │  ├─ loading.tsx
│  │  └─ not-found.tsx
│  ├─ components/
│  │  ├─ ui/                 # shadcn primitives
│  │  ├─ layout/             # sidebar, topbar, role shells
│  │  ├─ dashboard/          # stat cards, activity feeds
│  │  ├─ problems/           # problem list, detail, badges
│  │  ├─ editor/             # Monaco wrapper, console, result panel
│  │  ├─ assignments/
│  │  ├─ labs/
│  │  ├─ admin/
│  │  ├─ teacher/
│  │  ├─ charts/
│  │  ├─ data-table/
│  │  └─ shared/             # empty, error, skeleton, confirm dialogs
│  ├─ server/
│  │  ├─ auth/               # Auth.js config, session helpers
│  │  ├─ db/                 # Prisma client
│  │  ├─ services/           # domain logic
│  │  ├─ policies/           # resource authorization
│  │  ├─ api/                # handler wrapper, errors, pagination
│  │  ├─ queue/              # BullMQ setup and producers
│  │  ├─ judge0/             # Judge0 client and verdict mapping
│  │  ├─ cache/
│  │  ├─ rate-limit/
│  │  ├─ audit/
│  │  └─ reports/
│  ├─ worker/
│  │  ├─ index.ts
│  │  └─ jobs/
│  │     ├─ judge-submission.ts
│  │     ├─ recalculate-grade.ts
│  │     ├─ leaderboard-snapshot.ts
│  │     └─ deadline-reminders.ts
│  ├─ lib/
│  │  ├─ validations/
│  │  ├─ constants/
│  │  ├─ types/
│  │  ├─ hooks/
│  │  ├─ utils/
│  │  └─ config/
│  ├─ env.ts                 # server environment validation
│  ├─ proxy.ts               # Next.js request guard (or middleware.ts)
│  └─ instrumentation.ts
├─ tests/
│  ├─ unit/
│  ├─ integration/
│  └─ e2e/
├─ docs/
├─ docker/
│  ├─ web.Dockerfile
│  ├─ postgres/
│  │  └─ init/01-create-test-database.sql
│  ├─ worker.Dockerfile        # BullMQ judge worker (non-root, no public ports)
├─ docker-compose.yml
├─ docker-compose.dev.yml
├─ .env.example
├─ .nvmrc
├─ components.json
├─ next.config.ts
├─ tsconfig.json
├─ package.json
├─ package-lock.json
└─ README.md
```

The structure is intentionally split between **routes/components** and **server/domain logic**. Route handlers and RSC pages do not contain SQL, scoring logic, or authorization decisions.

---

## 6. Authentication and Authorization Strategy

### Authentication

- Auth.js Credentials provider.
- Email is normalized to lowercase and compared case-insensitively.
- Passwords are hashed with Argon2id. Plain-text passwords are never logged or returned.
- JWT session cookie is `HttpOnly`, `Secure` in production, and `SameSite=Lax`.
- Session lifetime is 8 hours by default.
- JWT claims: user ID, role, session version, issued-at, expiry.
- `sessionVersion` is incremented when an account is deactivated, a password changes, or a role changes. Server-side session validation rejects stale tokens immediately.
- Inactive, suspended, or deleted users cannot authenticate.
- Failed logins are rate-limited and locked temporarily after repeated failures.
- Super admin creates student/teacher accounts with temporary passwords; first login requires a password change.
- Self-service password reset is not required for v1. An admin-triggered reset is supported. Email-based reset can be added later if SMTP is configured.

### Authorization layers

1. **Route guard** — redirects unauthenticated users and blocks obviously wrong role paths.
2. **API/session guard** — loads the current user from the database and verifies active status and session version.
3. **Resource policy** — checks ownership/scoping for the specific entity.
4. **Service guard** — repeats critical invariants inside the transaction so a direct service call cannot bypass authorization.

The route guard is an optimization, not the security boundary.

### Permission matrix

| Capability | Super Admin | Teacher | Student |
|---|---|---|---|
| Manage users/roles/accounts | Full | None | None |
| Departments, sessions, semesters, courses, batches | Full | Read reference data | Read reference data |
| Create/edit/archive labs | Full | None | None |
| Assign primary teacher to lab | Full | None | None |
| View lab | All labs | Own active lab only | Enrolled labs only |
| Manage lab enrollment/batches | Full | View only (enrollment changes are admin-only) | View own |
| Manage lab schedule | Full | Read own lab | Read enrolled labs |
| Create/edit assignments | Any lab | Own lab only | None |
| Publish/archive assignments | Any lab | Own lab only | None |
| Add/edit questions and test cases | Any lab | Own lab only, while editable | None |
| View hidden test cases | All | Own lab only | Never |
| Run/submit code | Yes | Yes, as a preview/test | Accessible problems only |
| View submissions | All | Students in own lab | Own only |
| Review lab submissions and gradebook | All labs | Own lab only | Own submissions; own evaluation after finalization |
| Adjust/finalize marks and feedback | All labs; finalized changes require audited `overrideReason` | Own lab only, within assignment/question maximums, reason required; finalized grades locked | None |
| Export assignment/lab reports | All lab scopes | Own lab only (CSV/PDF) | None |
| View audit logs | All | None (own activity can be added later) | None |
| Leaderboards | All scopes | Own lab/college | Scoped read |
| Announcements/settings | Full | Read targeted announcements | Read targeted announcements |
| Export reports | All | Own lab only | None |

### Resource-scoping rules

- A teacher's lab is resolved from the active `TeacherLabAssignment`, never from a request parameter alone.
- A student's lab access is resolved from active `LabEnrollment`.
- A teacher can only see students enrolled in their lab and submissions/assignments tied to that lab.
- A student can only see their own submissions and grades.
- A student can only submit to a problem that is public or belongs to one of their published, targeted assignments.
- Inaccessible resources return `404` where returning `403` would reveal the existence of another lab's or student's data.
- Server code never trusts a client-provided role, student ID, lab ID, score, or submission status.
- Teacher grading services resolve active lab scope server-side; explicit assignment/batch/student IDs outside that lab (or outside enrollment/targeting for mutations) return `404`, and cross-student submission comparisons return `404`.
- Finalized `REVIEWED` grades are locked to teachers (`409 GRADE_FINALIZED`); super-admin overrides require a recorded `overrideReason` and write audit entries. Student grade endpoints scope to the authenticated student's own record and `REVIEWED` state; adjustment reasons, actor IDs, and other students' data are never exposed.

### CSRF and session protection

- Mutating custom APIs require a same-origin `Origin` check and JSON content type.
- Auth.js endpoints retain their built-in CSRF protection.
- Cookies use `SameSite=Lax`, `HttpOnly`, and `Secure` in production.
- Private responses use `Cache-Control: private, no-store`.
- All state-changing admin/teacher actions are audited with actor, action, entity, before/after metadata, IP, and user agent.
- Grading mutations additionally enforce per-actor action rate limits and validate marks against configured assignment/question totals; `MarksAdjustment` rows are append-only and paired with audit entries.

---

## 7. Security Architecture

| Threat | Mitigation |
|---|---|
| SQL injection | Prisma parameterized queries; raw SQL only for reviewed migrations/analytics with parameters |
| XSS | Markdown sanitization on write and render; strict CSP with nonce; never render source code as HTML |
| CSRF | SameSite cookies, Auth.js CSRF, same-origin checks on custom mutations |
| IDOR | Policy functions on every entity; scoped queries; no direct trust of IDs |
| Privilege escalation | Role read from DB session; fields like role/status/marks not accepted from client DTOs |
| Brute force | Redis-backed login rate limits and temporary account lockout |
| Hidden-test leakage | Student DTOs never include hidden test input, expected output, or hidden stdout; only pass/fail metadata |
| Code execution escape | Judge0 CE sandbox, no network, resource limits, separate host/network, no direct app-server execution |
| Student-to-student data leak | Submission/grade queries always filter by student ownership |
| Teacher cross-lab access | Every teacher query joins the active teacher-lab assignment |
| CSV formula injection | Prefix dangerous spreadsheet cells during export |
| Sensitive logging | Passwords, tokens, source code, and hidden tests excluded from logs |
| Secret exposure | Server-only env validation; no Judge0 token or DB URL in client bundles |
| Clickjacking | `frame-ancestors 'none'` |
| Dependency risk | Lockfile, audit, pinned images, regular updates |

Additional controls:

- Request body size limits.
- Source code length limit (for example 64 KB) and custom-input limit.
- Rate limits for login, run, submit, export, search, and general API use.
- Generic authentication errors to prevent account enumeration.
- Append-only audit logs for sensitive actions.
- Database backups and migration rollback procedure.
- HTTPS/HSTS in production.
- No public Judge0 port.

Phase 7 implementation details (see [`security.md`](security.md) for evidence and residual risks):

- `src/proxy.ts` generates a per-request nonce and applies `script-src 'self' 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, and `upgrade-insecure-requests` for HTTPS origins; API responses use `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`. `style-src 'self' 'unsafe-inline'` remains for React/Recharts inline styles; no third-party origins are allowed.
- `src/lib/security/headers.ts` / `next.config.ts` set static headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` restrictions, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-DNS-Prefetch-Control: off`, and HSTS.
- Production environment validation (`src/env.ts`) rejects non-HTTPS `NEXTAUTH_URL` (except a loopback-only `ALLOW_INSECURE_LOCAL_HTTP` escape hatch that the prod overlay forces false), placeholder/weak `NEXTAUTH_SECRET`/`JUDGE0_AUTH_TOKEN`, and default/weak database passwords; Auth.js secure-cookie usage is derived from the HTTPS scheme.
- `getClientIp()` prefers proxy-overwritten `X-Real-IP` and otherwise takes the last `X-Forwarded-For` entry; Caddy overwrites both `X-Real-IP` and `X-Forwarded-Proto` so clients cannot spoof rate-limit/audit keys.
- The worker exposes a loopback-only `/health` liveness endpoint (queue metadata only, no credentials/job data); Compose uses it for the worker health check. `judge0-server` has a TCP Puma health check. Both reported healthy on Docker Desktop/WSL2 (2026-12-26); re-verify on native Linux. Judge0 `GET /workers` returned `available: 0` (and `[]` before enqueue) while Resque workers processed submissions, so that endpoint is not a reliable lone liveness signal.
- `npm audit` dependency hygiene: root overrides `dompurify@3.5.2`, `deepmerge-ts@8.0.3`, and `effect@3.22.6` resolved the monaco/DOMPurify and Prisma CLI advisories; `npm audit` reports 0 vulnerabilities on 2026-12-26. Prisma validate/generate/migrate status/migrate deploy, full suites, and fresh images were re-verified; the compatibility risk of forcing transitive Prisma tooling versions is documented in [`security.md`](security.md).
- Runtime verification on Docker Desktop/WSL2 (2026-12-26) caught and fixed two production-hardening issues: `web` was missing `JUDGE0_AUTH_TOKEN` (causing production env validation failure/`/api/v1/health` 503), and upstream Judge0 startup scripts dumped all container secrets to logs. `JUDGE0_AUTH_TOKEN` is now passed to `web` and `worker`, and read-only patched `docker/judge0-server.sh`/`docker/judge0-worker.sh` scripts keep `/api/environment` while suppressing the env dump (fresh logs had 0 secret matches).

---

## 8. Code Execution Design

### Judge0 configuration

- Judge0 CE runs in its own Docker network.
- The Judge0 API is reachable only by the worker and, if needed, the web process for a health check. It is not exposed publicly.
- Submission requests set:
  - CPU time limit and wall time limit;
  - memory limit;
  - process/thread limit;
  - file-size limit;
  - network disabled;
  - stderr/stdout limits.
- Language IDs live in server-side configuration, not in client code.
- Supported languages: Python, C, C++, Java, JavaScript.

### Run vs Submit

**Run**

- Runs sample/visible tests or one custom input.
- Does not affect progress, leaderboard, or assignment marks.
- Uses only test cases the student is allowed to see.

**Submit**

- Runs all visible and hidden tests.
- Only a fully accepted submission counts as solved.
- Hidden test inputs, expected outputs, and raw hidden stdout are never returned to the student.
- The student sees hidden test count and pass/fail metadata only.

### Verdicts

`PENDING`, `RUNNING`, `ACCEPTED`, `WRONG_ANSWER`, `TIME_LIMIT_EXCEEDED`, `MEMORY_LIMIT_EXCEEDED`, `COMPILATION_ERROR`, `RUNTIME_ERROR`, `SYSTEM_ERROR`.

### Phase 4 implementation status

Implemented:

- Judge0 CE client (`src/server/judge0/`) with `X-Auth-Token` authentication, create/poll submission calls, base64=off responses, output truncation, configurable request timeout/poll limits, and Judge0 status → internal verdict mapping (including compile/runtime/time/memory failures and `SYSTEM_ERROR` for unexpected states or timeouts).
- Per-submission Judge0 payload sets CPU time limit, wall time limit, memory limit, process/thread cap, file-size cap, network disabled, and stdout/stderr limits; language IDs are server-side env values (`JUDGE0_LANGUAGE_ID_*`) for Python, C, C++, Java, and JavaScript.
- Worker (`src/worker/jobs/judge-submission.ts`) loads visible tests for Run (or custom input) and all visible+hidden tests for Submit, validates output comparison, and stores redacted hidden results.
- Queue reliability: `jobId = submissionId`, conditional `PENDING → RUNNING` claim with `startedAt`, retry reset of state/results when BullMQ retries transient failures, exponential backoff, and stale `RUNNING` sweep to `SYSTEM_ERROR`. Queue-unavailable handling returns `503 SUBMISSION_QUEUE_UNAVAILABLE` after marking the submission `SYSTEM_ERROR`.
- Security/reliability tests: hidden-test redaction in workspace/submission DTOs, IDOR/ownership checks, assignment-window denial, CSRF/content-type checks, source/custom-input limits, rate-limit 429 `Retry-After`, worker idempotency/progress semantics, and stuck-job recovery.

Pending external verification:

- Real Judge0 CE execution for all five languages and isolate sandbox/network/resource-limit behavior remain unverified. Runtime verification on Windows 11 + Docker Desktop/WSL2 on 2026-12-26 verified clean `web`/`migrate`/`worker` image builds, full base stack startup/healthchecks, production Caddy localhost HTTPS/secure cookies/header overwrite, network/privilege isolation, and Judge0 auth/config/`enable_network` rejection; direct authenticated submissions for all five languages returned HTTP 201 then status `13 Internal Error` with missing `/box/<source>` because Isolate cgroup v1 setup fails on cgroup-v2-only WSL2, and `/workers` reported `available: 0` despite running Resque workers. Native Linux Judge0 CE execution and public-DNS/ACME TLS issuance remain required (see [`docs/docker-verification.md`](docker-verification.md) sections 12.4–12.5). `SMOKE_LIVE_EXECUTION=true` exercises live Runs once a native Linux host is available.
- Local verification used injected queue/Judge0 fakes for the default suite and the `503 SUBMISSION_QUEUE_UNAVAILABLE` smoke path because Docker/WSL was unavailable during Phase 4 development and the default local Redis was 3.0.504. The real Redis/BullMQ path (deduplication, Worker retries/backoff, the actual worker entrypoint, and the `HttpJudge0Client` HTTP contract with `X-Auth-Token`, payload limits, Run/Submit persistence, and stale-row sweep) was verified separately against a temporary Redis 7.4.11 with a mock HTTP Judge0 contract server; that is not live Judge0 CE evidence.
- Known Judge0 CE 1.13.1 behavior: status 5 is only Time Limit Exceeded, and isolate cgroup OOM kills map to Runtime Error (status 12). There is no distinct memory-exceeded status, so real memory violations surface as `RUNTIME_ERROR`; internal `MEMORY_LIMIT_EXCEEDED` mapping remains defensive. The client clamps memory to Judge0's 2048 KB minimum, and Compose sets Judge0 max limits to match application bounds.

### Reliability

- BullMQ job contains only the submission ID, not source code or hidden tests.
- Worker jobs are idempotent.
- Transient infrastructure failures are retried with backoff.
- A submission stuck in `RUNNING` beyond a threshold is marked `SYSTEM_ERROR`.
- Judge0 results are mapped to a stable internal verdict.
- Rate limits prevent queue flooding.
- Source code is stored for teacher review, but never logged.

---

## 9. Analytics, Leaderboards, and Reports

### Metrics definitions

- **Total students:** non-deleted users with role `STUDENT`.
- **Active/inactive students:** account status `ACTIVE` vs other statuses. A separate “active in last 30 days” metric will be shown when useful.
- **Submissions:** exclude run-only executions.
- **Successful submission:** terminal verdict `ACCEPTED`.
- **Failed submission:** any terminal non-accepted verdict.
- **Acceptance rate:** accepted submissions / total submitted (excluding runs).
- **Problems solved:** unique problems with at least one accepted submission.
- **Current streak:** consecutive days with at least one accepted submission, using the configured college timezone.
- **Assignment completion:** accepted/graded questions according to the assignment policy.

No dashboard statistic will be hard-coded.

Phase 7 performance implementation: large admin analytics aggregates are computed with parameterized SQL in PostgreSQL (submission summary/windows/30-day trend/per-lab/per-department and flat grade stats), and leaderboard loads use flat raw SQL for large `Submission`/`AssignmentGrade` tables joined with small lookup tables in memory; concurrent stale rebuilds coalesce per scope and rebuild all periods for that scope in one pass; `localDateKey` reuses a cached `Intl.DateTimeFormat`. One measured index, `Submission_submittedAt_id_idx` (`@@index([submittedAt, id])` migration `20261225120000_phase7_submission_timeline_index`), was added for the teacher lab-scoped submission timeline; full-scan counts and leaderboard rebuild aggregates were intentionally not indexed. See [`performance.md`](performance.md) for plans, load/queue results, and limitations.

### Leaderboard formula (implemented in Phase 6)

Leaderboard snapshots use:

- Unique solved problems per period (any accepted non-run-only submission in the window): Easy 10, Medium 25, Hard 50 points by default.
- Assignment points: each non-PENDING graded assignment due in the period contributes `round((finalScore / totalMarks) × 50)`, capped at 500 per period by default.
- Consistency points: current streak (1 point/day, capped at 30 days) plus active days in the period (1 point/day, capped at 30 days) by default.
- Total = coding points + assignment points + consistency points.
- Acceptance rate = accepted / all non-run-only submissions in the period.

Tie-breakers: total points, hard solved, medium solved, acceptance rate, earliest last accepted submission, then student ID for stable ordering.

Scopes: college, department, lab. Periods: all-time, monthly (calendar month in college timezone), weekly (ISO week, Monday start, in college timezone). Snapshots are recalculated lazily when stale/missing, periodically by the worker (`LEADERBOARD_REBUILD_INTERVAL_MS`), and after relevant events via dirty/cache invalidation hooks; an explicit admin rebuild and weight-save rebuild are audited. Weights live in `SystemSetting` key `leaderboard.weights` and default to `DEFAULT_LEADERBOARD_WEIGHTS` in `src/lib/leaderboard.ts` when unset/invalid; invalid college timezone falls back to `Asia/Kolkata`. Run-only executions are excluded from points, acceptance, active days, streaks, and reminders.

### Reports

- CSV exports for scoped leaderboards, department/lab performance, analytics summary, assignment results, and lab performance.
- PDF reports for leaderboards, department/lab performance, analytics summary, and assignment results.
- Exports apply the same authorization rules as the UI; out-of-scope resources return `404`.
- CSV cells are sanitized against formula injection and include a UTF-8 BOM.
- Reports never include hidden test content.
- Phase 5 implements teacher-scoped `assignment-results` and `lab-performance` exports in CSV and PDF at `/api/v1/teacher/exports`, reachable from `/teacher/grades` and `/teacher/analytics`. CSV uses a UTF-8 BOM and prefixes dangerous cells against formula injection; PDF is generated server-side by `src/lib/pdf.ts` (ASCII/Helvetica tables, pagination, deterministic output). Both audit export actions and reject cross-lab/unknown assignments with `404`.
- Phase 5 teacher analytics are DB-backed and lab-scoped: active lab students, assignment/batch/question breakdowns, completion (all assignment questions credited), accepted rate (accepted assignment-linked non-run-only submissions / total), graded-student mark averages/highest/lowest, and pending evaluation. No fake or hard-coded metrics are used. Phase 6 replaces the admin analytics placeholder with live college analytics and extends teacher analytics with 30-day trends, weekly/monthly activity, and lab leaderboard snapshots.
- Phase 6 adds `GET /api/v1/admin/reports` (`type=leaderboard|department-performance|lab-performance|analytics-summary`, `format=csv|pdf`, optional `scope`/`scopeId`/`period`, audited `ADMIN_REPORT_EXPORTED`) and `GET /api/v1/teacher/reports` (`type=leaderboard|lab-performance|assignment-results`, `format=csv|pdf`, optional `period`, required `assignmentId` for assignment-results; audited `TEACHER_REPORT_EXPORTED` or the Phase 5 export actions). The admin and teacher report pages/components link to these endpoints; filenames, headers, BOM, formula protection, and PDF markers are covered by integration and smoke tests.

---

## 10. UI/UX Direction

The reference images are treated as inspiration only. The visual identity, layout, and components will be original.

- Neutral slate/zinc surfaces, one primary accent, semantic success/warning/danger colors.
- Subtle borders and shadows; no excessive gradients or animations.
- Dark and light themes using shared CSS variables.
- Geist or Inter for UI; a monospace font for code.
- Role-specific sidebars (Phase 6 navigation is wired):
  - **Student:** Dashboard, Problems, Assignments, Labs, Grades, Leaderboard, Notifications, Submissions, Profile.
  - **Teacher:** Dashboard, My Lab, Students, Assignments, Question Bank, Submissions, Gradebook, Analytics, Leaderboard, Notifications, Profile.
  - **Super Admin:** Dashboard, Students, Teachers, Departments, Labs, Assignments, Problem Bank, Grades, Analytics, Leaderboards, Reports, Announcements, Notifications, Audit Logs, Settings, Profile.
- Top bar with global search form (`/search`), live notification bell (`/notifications`), theme toggle, and account menu; shared `/notifications` and `/search` pages render inside the role-aware shell.
- Student problem workspace:
  - Resizable split panel.
  - Description/examples/constraints on the left.
  - Monaco editor, language selector, Run/Submit, console, and test results on the right.
  - Mobile layout switches to tabs.
  - Sample tests visible; hidden tests represented only by count and pass/fail.
- Shared states: skeletons, empty states, error states, confirm dialogs, toasts.
- Tables support search, filtering, sorting, and pagination.
- Accessibility: keyboard navigation, focus states, ARIA labels, sufficient contrast, reduced-motion support.

---

## 11. API Conventions

Base path: `/api/v1`.

Success envelope:

```json
{ "data": {}, "meta": { "page": 1, "pageSize": 20, "total": 100 } }
```

Error envelope:

```json
{ "error": { "code": "FORBIDDEN", "message": "You do not have access to this lab." } }
```

Rules:

- Zod validation on every request body and query.
- Pagination defaults to 20, maximum 100.
- Sort/filter fields are allow-listed.
- Every handler is wrapped with authentication, error handling, request IDs, and no-store headers.
- Mutating handlers require origin checks.
- API never returns password hashes, hidden tests, Judge0 tokens, or internal stack traces.

Core endpoint groups:

- `/me`, `/me/password`
- `/students`, `/teachers`, `/departments`, `/sessions`, `/semesters`, `/batches`, `/courses`
- `/labs`, `/labs/:id/teacher`, `/labs/:id/batches`, `/labs/:id/enrollments`, `/labs/:id/schedule`
- `/assignments`, `/assignments/:id/questions`, `/assignments/:id/grades`
- `/problems`, `/problems/:id`, `/problems/:id/test-cases`, `/problems/:id/templates`
- `/submissions`, `/submissions/:id`, `/runs`
- `/leaderboard`, `/analytics/...`, `/reports/...`
- `/notifications`, `/announcements`, `/search`
- `/admin/audit-logs`, `/admin/settings`, `/health`
- `/teacher/submissions`, `/teacher/submissions/:id`, `/teacher/submissions/filter-options`
- `/teacher/grades`, `/teacher/grades/:studentId` (+ `/adjust`, `/feedback`, `/finalize`, `/recalculate`), `/teacher/analytics`, `/teacher/exports`
- `/admin/grades`, `/admin/grades/:studentId` (+ grading mutations), `/student/grades`, `/student/grades/:assignmentId`
- Phase 6 endpoints: `/admin/leaderboards` (+ `/weights` `PUT`, `/rebuild` `POST`), `/admin/reports`, `/teacher/leaderboard`, `/teacher/reports`, `/student/leaderboard`, `/notifications` (+ `/unread-count`, `/[id]/read`, `/read-all`), `/search`

---

## 12. Testing and Operations

- **Unit tests:** scoring, leaderboard formula, permission policies, date/deadline logic, validators. Phase 5 adds late-penalty/auto-score/percentage/finalization helpers, grading schemas, and PDF layout/escaping/pagination tests. Phase 6 adds leaderboard scoring/timezone period windows/streak/ranking tie-breaker tests, notification reminder tier/link tests, Phase 6 validation schemas, and shared user-route wrapper tests. Phase 7 adds CSP/header/env-validation/cookie-derivation tests, static unsafe-HTML-sink and mutating-route-wrapper CSRF scans, and worker-health endpoint tests (**26 files / 240 tests** passed locally; post-override re-run 2026-12-26).
- **Integration tests:** auth, lab scoping, one-teacher-per-lab, enrollment, grading, hidden-test redaction, exports. Phase 5 adds automatic/manual grading, worker recalculation, gradebook/not-submitted coverage, student privacy/REVIEWED gating, DB-backed analytics, CSV/PDF exports, super-admin overrides, audit logs, CSRF/rate limits, and lab-scope denial. Phase 6 adds leaderboard calculation/snapshot/cache/scope tests, weight update/rebuild audit tests, notification list/ownership/read-all/fan-out/deadline dedupe tests, role-scoped search and hidden/draft/out-of-scope exclusion tests, admin/teacher CSV/PDF report tests, and Phase 6 API auth/role/CSRF/validation tests. Phase 7 adds `security-audit.test.ts` (5 tests: hidden-test sentinel redaction + cross-student/cross-lab IDOR, role boundaries + teacher cross-lab 404s, mutation-wrapper CSRF/JSON matrix, literal XSS storage + unsafe notification links, spoofed proxy headers) and fixes the live BullMQ `attemptsMade` race. With Redis 5+ configured via `REDIS_URL`/`LIVE_BULLMQ_REDIS_URL`, **30 files / 134 tests** passed with 0 skipped (post-override re-run 2026-12-26); without Redis the live suites skip.
- **Smoke test:** HTTP smoke covers all roles/pages plus Phase 2–6 admin/teacher/student flows, leaderboard pages/APIs with cross-scope 404s, weights/rebuild audits, admin and teacher CSV/PDF reports, scoped search, notification unread/read/read-all/ownership/CSRF flows, and hidden-test redaction (43 checks against a production build on a seeded test DB; also 43 checks passed in Docker/Compose mode against the Compose stack on Docker Desktop/WSL2 on 2026-12-26).
- **E2E tests (Playwright + @axe-core/playwright):** production build with mock Judge0 (`scripts/mock-judge0.ts`), real worker entrypoint, test PostgreSQL/Redis; auth storage state per role; covers RBAC, full student run/submit → teacher adjust/finalize → student grade flow, nonce CSP/security headers/CSRF/cookie flags, WCAG 2.1 AA axe scans (light/dark), keyboard skip link/login/split-pane, reduced motion, responsive tablet/laptop/desktop/mobile (Pixel 7), and full-page student flow (**26 tests passed**; post-override re-run 26/26 on 2026-12-26). See [`accessibility.md`](accessibility.md). The mock Judge0 is not real sandbox evidence.
- **Security tests:** IDOR/permission matrix, hidden-test leakage/sentinel redaction, CSRF origin/content-type checks across route wrappers, rate limits/lockout, proxy-header spoofing, mark tampering, literal XSS payload storage/unsafe notification links, CSP/header/cookie checks, and CSV formula-injection checks; audit results (0 vulnerabilities on 2026-12-26 via verified overrides) and residual override/native-Linux/Judge0 gaps are in [`security.md`](security.md).
- **Performance tests:** `perf:query-plan` (measured plans on synthetic scale data, one justified index), `perf:load` (mixed dashboard/API load), and `perf:queue` (100-job BullMQ load with mock Judge0) — see [`performance.md`](performance.md).
- **CI:** `.github/workflows/ci.yml` has a `verify` job (lint, typecheck, unit + integration with live BullMQ Redis DB, build, reset/seed, smoke) and an `e2e` job (Playwright Chromium install, `npm run test:e2e`, artifact upload on failure).
- **Observability:** structured logs, request IDs, health checks, worker metrics, error tracking integration point; Phase 6 worker logs leaderboard rebuild and notification dispatch summaries (`worker.leaderboard_snapshots_rebuilt`, `worker.notifications_dispatched`, and error variants); Phase 7 adds a loopback-only worker `/health` endpoint reporting liveness and queue metadata, and a worker Compose healthcheck (both verified 200/healthy on Docker Desktop/WSL2 2026-12-26); `judge0-server` TCP healthcheck also reported healthy there, while Judge0 `/workers` reported `available: 0` despite running Resque workers and needs rechecking on native Linux.
- **Backups and restore:** `scripts/backup-postgres.sh` creates daily custom-format compressed `pg_dump` archives with archive validation, SHA-256 checksum, restrictive permissions, and default 14-day retention (always keeping newest); `scripts/restore-postgres.sh` verifies checksum/archive, restores to a fresh target (or `--clean`), and prints verification row counts. A local PostgreSQL 18 restore drill passed on 2026-12-25 (backup 223,077 bytes; source/restored counts `migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`; `Submission_submittedAt_id_idx` present; `--clean` restore passed; Prisma migrate status up to date). A Docker/Compose-mode drill on Docker Desktop/WSL2 passed on 2026-12-26 against Compose `postgres` (backup 116,039 bytes, SHA-256 OK, fresh restore counts matched, index present, 7 migrations, 2 hidden tests preserved, `--clean` and retention pruning passed, Prisma status up to date); repeat on the native Linux production host before sign-off. See [`production-operations.md`](production-operations.md).
- **Production deployment hardening:** `docker-compose.yml` requires `POSTGRES_PASSWORD` (no default), binds `web` to loopback, adds worker/Judge0 health checks; `docker-compose.prod.yml` + `docker/Caddyfile` add Caddy TLS termination on 80/443, remove `web`'s host port, force `ALLOW_INSECURE_LOCAL_HTTP=false`, require HTTPS `NEXTAUTH_URL`, add HSTS, and overwrite `X-Real-IP`/`X-Forwarded-Proto`. Compose config validation passed statically for base and prod overlay on 2026-12-25/26. Runtime verification on Docker Desktop/WSL2 (2026-12-26, not native Linux) confirmed clean image builds, base/prod stack startup and healthchecks, Caddy localhost HTTPS redirect/HSTS/nonce CSP/secure cookies/header overwrite, Judge0 API/config/network isolation/secret-log suppression, Docker-mode smoke (43), and Docker-mode backup/restore; native Linux deployment, public ACME TLS, and real Judge0 CE Isolate five-language/resource-limit/worker-recovery verification remain blocked until a native Linux host is available.
- **Migrations:** every schema change is a committed migration; seed data is idempotent and development-only. Phase 7 adds the single measured migration `20261225120000_phase7_submission_timeline_index`.

---

## 13. Assumptions and Open Decisions

These defaults were approved with the architecture and remain in effect unless explicitly revised:

1. **Deployment target:** single Linux/Docker host running Docker Compose (approved; Phase 1 services only until later phases). Vercel-only is not sufficient for self-hosted Judge0.
2. **Notifications:** v1 will provide in-app notifications. Email delivery is optional and needs SMTP/API credentials.
3. **Self-service password reset:** admin-issued reset in v1; email reset optional.
4. **Avatars:** initials by default; no file-upload storage in v1.
5. **College timezone:** configurable, default `Asia/Kolkata`.
6. **Lab enrollment authority:** only the super admin adds/removes students; teachers can view and target batches but cannot change enrollment.
7. **Problem editing:** published assignment questions/test cases become immutable except for super-admin override, to protect grading integrity.
8. **Leaderboard weights:** initial formula above, configurable later.
9. **PDF generation:** server-side PDF generation; no headless browser. Phase 5 implements a dependency-free Helvetica/ASCII PDF generator (`src/lib/pdf.ts`) for report tables with pagination.
10. **Academic data:** seeded demo data will use real database records, not hard-coded UI values.

---

## 14. Approval Gate

Architecture, database design, and phase plan were approved on 2026-12-19 with the instruction to proceed with **Phase 1 only** using Docker Compose.

- Phases 1–6 are implemented and documented in `docs/roadmap.md` (Phase 5 verified locally 2026-12-23; Phase 6 verified locally 2026-12-24; live Docker/Judge0 CE validation remains pending on a native Linux Docker host).
- Phase 7 was approved and implemented on 2026-12-25 and further verified on 2026-12-26, but is **not marked complete**: lint/typecheck/unit/integration/E2E/smoke, build, performance/accessibility/security checks, dependency audit (0 vulnerabilities via verified overrides), static Compose/prod-overlay validation, local and Docker-mode backup/restore drills, and Docker Desktop/WSL2 runtime checks (clean image build, base/prod stack health, Caddy localhost HTTPS/secure cookies/header overwrite, Docker-mode smoke) passed. Native Linux Docker Engine deployment, public-DNS/ACME TLS issuance, Judge0 `/workers` availability recheck, and real Judge0 CE Isolate sandbox/five-language/resource-limit/hidden-result/worker-recovery verification remain blocked on a native Linux Docker host. See `docs/roadmap.md`, [`security.md`](security.md), [`docker-verification.md`](docker-verification.md), and [`production-operations.md`](production-operations.md). Do not claim production readiness until the blocked acceptance criteria in section 12.5 of `docker-verification.md` are executed/verified.
