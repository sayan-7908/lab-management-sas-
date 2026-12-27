# College Code Hub — Phase Plan

> This roadmap follows the requested seven phases. Each phase ends with a working vertical slice, database migration(s), seed updates, tests, and a short verification report. No phase is considered complete if its features are UI-only.

## Phase 1 — Foundation, Database, Authentication, RBAC, Layouts

**Status:** Complete — verified 2026-12-19.

**Goal:** A secure, runnable application skeleton with real authentication and role-aware shells.

Deliverables:

- Initialize Next.js App Router, TypeScript strict mode, Tailwind CSS, shadcn/ui, Lucide, and the shared design system.
- Configure Prisma, PostgreSQL, Redis, environment validation, and Docker development services.
- Implement the initial schema for users, students, teachers, departments, semesters, academic sessions, batches, courses, labs, and teacher-lab assignments.
- Add Auth.js Credentials authentication with Argon2id, JWT sessions, session versioning, password change, and admin-issued temporary passwords.
- Add server-side route protection and resource policy foundations.
- Add base rate limiting, structured logging, request IDs, error handling, and audit-log infrastructure.
- Build role-specific dashboard layouts, sidebars, top bars, theme toggle, loading skeletons, empty states, and error states.
- Seed the super admin and minimal reference data.
- Add CI for lint, typecheck, unit tests, Prisma validation, and build.

Acceptance criteria:

- Login, logout, first-login password change, and session invalidation work against PostgreSQL.
- A student, teacher, and super admin are redirected to their correct shells.
- Cross-role page/API access is blocked server-side.
- The application starts from a clean clone using the documented commands.
- No dashboard statistic is hard-coded; Phase 1 shells show empty states until real data exists.

Verification summary:

- `npm run verify` passes: ESLint, TypeScript strict typecheck, unit tests (6 files / 71 tests), integration tests (6 files / 31 tests against PostgreSQL 17 and Redis), and production build.
- Prisma schema validates, migration `20261219084629_init_phase1` is applied, and `prisma migrate status` reports the database schema is up to date.
- Seed runs successfully and is idempotent across repeated runs; existing passwords are preserved.
- HTTP smoke test (`npm run smoke`) passes 22 checks against the production server, including login/logout for all three roles, cross-role page and API denials, CSRF/content-type enforcement, admin-issued temporary password, forced password change, and immediate session invalidation. It also passes against a packaged Next.js standalone bundle.
- Local services used for verification: embedded PostgreSQL 17.12 (port 5433) and Redis 3.0.504 because Docker/WSL was unavailable in the local environment. `docker-compose.yml`, `docker-compose.dev.yml`, `docker/web.Dockerfile`, and the PostgreSQL init script are authored and YAML-validated, but Docker image/Compose execution has not been run locally and must be checked on a Docker-capable host. CI uses PostgreSQL 17 and Redis 7 services.

## Phase 2 — Super Admin Organization and Lab Management

**Status:** Complete — verified 2026-12-19.

**Goal:** The super admin can run the entire academic and lab setup from real database-backed screens.

Deliverables:

- Super Admin dashboard counts from live queries.
- Student management: create, edit, deactivate, search, filter, assign department/semester/batch, view profile and coding performance.
- Teacher management: create, unique teacher ID generation, department assignment, activate/deactivate, profile.
- Departments, academic sessions, semesters, courses, and batches.
- Lab management: create/edit/archive labs, assign one primary teacher, assign lab batches, enroll students, schedule labs.
- Enforce one teacher per lab transactionally and with partial unique indexes (later extended so one teacher can cover multiple labs; see the post-Phase 2 multi-lab update below).
- Admin audit log for account, lab, enrollment, and assignment changes.
- Global announcements and system settings for college profile, active session, and timezone.
- CSV export for admin student/teacher/lab lists.
- Real admin analytics: totals, active/inactive accounts, submissions, and department/lab summaries where data exists.

Acceptance criteria:

- An active lab always has exactly one teacher; attempts to assign a second teacher to a lab fail safely.
- Lab enrollment is independent of department.
- Super admin sees all labs; teachers and students cannot access admin APIs.
- All counts are database-derived.
- Sensitive mutations create audit entries.

Verification summary:

- `npm run verify` passes: ESLint, TypeScript strict typecheck, unit tests (10 files / 110 tests), integration tests (10 files / 47 tests against PostgreSQL 17 and Redis), and production build.
- Prisma migration `20261219102838_phase2_lab_management` is applied; transactional services and the Phase 1 partial unique index enforce one active teacher per lab. Attempts to assign a second teacher to a lab fail safely. (The Phase 2 one-lab-per-teacher limit was later relaxed; see the multi-lab update below.)
- Seed runs successfully and remains idempotent; it adds Phase 2 demo data (a second department, a past academic session, a second batch and course, draft lab `LAB-NET-1`, lab batch, enrollment, schedule, and a global announcement) while preserving existing accounts and passwords.
- HTTP smoke test (`npm run smoke`) passes 28 checks against the production server, including all Phase 2 admin pages, live admin API reads and analytics, CSV exports with UTF-8 BOM and formula-injection protection, CSRF/JSON enforcement, audit history, and teacher/student denial from admin APIs.
- Submission analytics was intentionally an explicit `available: false` placeholder until the Phase 4 submission schema shipped; no synthetic metrics are displayed. It remains a placeholder pending the analytics phase.
- Local services used for verification: embedded PostgreSQL 17.12 (port 5433) and Redis 3.0.504 because Docker/WSL was unavailable in the local environment. Docker image/Compose execution for the Phase 2 migration and stack remains pending and must be checked on a Docker-capable host. CI uses PostgreSQL 17 and Redis 7 services.

**Post-Phase 2 update (2026-12-27) — multi-lab teacher assignments:** Migration `20261227000000_allow_multiple_labs_per_teacher` drops `TeacherLabAssignment_active_teacher_key` so one teacher can be responsible for multiple labs, while keeping `TeacherLabAssignment_active_lab_key` (one active teacher per lab) and `TeacherLabAssignment_timeline_check`. Admin lab/teacher screens and CSV exports show all active labs per teacher. Teacher pages/services resolve scope from active assignments plus the `cch_teacher_lab` selected-lab cookie (set via the teacher-authenticated, same-origin `/api/v1/teacher/lab-context` API and validated on every request with deterministic fallback); the layout shows a lab switcher, and cross-lab resources still return 404. Integration coverage includes multi-lab assignment constraints, selected-lab fallback, API switching, CSV export, and cross-lab isolation. Phase 7 status is unchanged — still incomplete and blocked on native Linux/Judge0 verification.

## Phase 3 — Teacher Dashboard, Assignments, and Question Authoring

**Status:** Complete — verified 2026-12-20.

**Goal:** A teacher can manage their own lab’s assignments and coding questions end-to-end.

Deliverables:

- Teacher dashboard with assigned lab, active students, active assignments, pending evaluation, completion, and performance from live data.
- Teacher lab roster, batch filters, enrollment read-only view, and lab schedule view.
- Assignment CRUD with title, description, instructions, start/deadline, batch targeting, marks, late policy, and draft/published/archived states.
- Question authoring: problem details, difficulty, examples, constraints, starter templates for Python/C/C++/Java/JavaScript, visible and hidden test cases, time/memory limits.
- Publish validation: at least one visible test, at least one hidden test, starter code, valid limits, and valid deadlines.
- Immutability after publish, with audited super-admin override.
- Teacher submission and student-progress views scoped to their lab.
- Super-admin assignment monitoring and override screens.
- Server-side tests for teacher cross-lab denial.

Acceptance criteria:

- A teacher can only access their own lab and its students.
- Draft content is invisible to students.
- Hidden test cases are visible only to the owning teacher and super admin.
- A teacher cannot create an assignment for another lab.
- Publishing a valid assignment makes it visible to the correct targeted students.

Verification summary:

- `npm run verify` passes: ESLint (zero warnings), TypeScript strict typecheck, unit tests (13 files / 132 tests), integration tests (16 files / 71 tests against PostgreSQL 17 and Redis), and production build.
- Prisma schema validates; migration `20261219110432_phase3_assignments_and_problems` is applied and `prisma migrate status` reports the database schema is up to date. The migration adds the approved Phase 3 enums/models plus SQL checks for assignment timelines and late penalties, positive points and ordering, problem limits and visibility/lab scoping, and test-case ordering.
- Seed runs successfully and remains idempotent. It adds Phase 3 demo data: published problem `Sum of Digits` with starter templates, visible and hidden tests; draft problem `Reverse a String`; and published assignment `Loops and Number Basics` (deadline 2027-01-15) targeted to the whole active lab. Existing account passwords are preserved.
- Teacher lab scope is always derived from the active `TeacherLabAssignment`, never from a client-supplied `labId`. Cross-lab resources return 404 and a teacher without an active lab receives `403 NO_ACTIVE_LAB`; unit and integration tests cover cross-lab denial and lab-scope resolution.
- Assignment and problem lifecycle rules are enforced server-side: publication requires at least one question, a future deadline, starter templates, visible and hidden tests, and valid limits; published/archived assignments, published/archived problems, and problems used in published assignments are locked for teachers; super-admin overrides require a recorded reason and create audit entries (`ASSIGNMENT_OVERRIDE_UPDATED`, `PROBLEM_OVERRIDE_UPDATED`, question/test-case override actions). Reordering questions and test cases validates that every existing ID is supplied exactly once.
- Student assignment APIs list only published assignments in labs with active enrollment and matching batch targeting (or whole-lab targeting), never expose draft or untargeted assignments, filter hidden test cases at the query level, and expose only a hidden-test count.
- Phase 3 submission review and grading screens remain explicitly unavailable placeholders (`available: false`) until Phases 4–5; no submission or evaluation statistics are fabricated.
- HTTP smoke test (`npm run smoke`) passes 33 checks against the production server, adding Phase 3 admin assignment/problem pages and live APIs, teacher dashboard/lab/students/assignments/question bank/submissions pages, teacher problem and assignment creation/publish plus lock and override guards, audited super-admin overrides, and student assignment visibility with hidden-test filtering. Throwaway Phase 3 assignments, problems, and audit rows are removed in cleanup.
- Local services used for verification: embedded PostgreSQL 17.12 (port 5433) and Redis 3.0.504 because Docker/WSL was unavailable in the local environment. Docker image/Compose execution for the Phase 3 migration and stack remains pending and must be checked on a Docker-capable host. CI uses PostgreSQL 17 and Redis 7 services.

## Phase 4 — Student Experience, Monaco Workspace, and Judge0

**Status:** Implementation accepted — verified locally 2026-12-21; live Docker/Judge0 CE validation remains pending on a Docker-capable host.

**Goal:** Students can browse problems, write code, run sample/custom input, and submit against real tests.

Deliverables:

- Student dashboard with real solved count, submissions, acceptance rate, streak, deadlines, recent activity, and progress.
- Student problem list and LeetCode-inspired problem detail/workspace.
- Monaco Editor with language selection, starter code, formatting-safe layout, resizable panels, and mobile tabs.
- Run with sample tests or custom input; Submit with all tests.
- Submission API, BullMQ worker, Judge0 CE integration, polling, and result display.
- Support Python, C, C++, Java, and JavaScript with real Judge0 language IDs.
- Verdict display, compilation errors, runtime errors, execution time, memory, and visible test results.
- Hidden test results reduced to pass/fail metadata.
- Submission history and own-submission detail pages.
- Rate limits, source-size limits, and queue backpressure.

Acceptance criteria:

- A real Judge0 execution succeeds for every supported language.
- Code is never executed in the Next.js process.
- Students cannot see hidden inputs, expected outputs, or hidden raw output.
- A student cannot read another student’s submission.
- Run-only executions do not affect progress or scores.
- The workspace is usable at desktop, tablet, and mobile widths.

Verification summary:

- `npm run verify` passes: ESLint (zero warnings), TypeScript strict typecheck, unit tests (17 files / 159 tests), integration tests (20 files / 89 tests against PostgreSQL 17 with injected queue/Judge0 fakes; the opt-in live Redis/BullMQ file skips unless `LIVE_BULLMQ_REDIS_URL` is set), and production build.
- Live Redis/BullMQ verification: against a temporary local Redis 7.4.11 instance (port 6380), the full integration suite passed 21 files / 91 tests with `LIVE_BULLMQ_REDIS_URL` and `REDIS_URL` pointed at Redis 7. The live BullMQ suite verifies duplicate `jobId` enqueue deduplication, real BullMQ `Worker` consumption with retry/backoff (including `attemptsMade === 2` after a transient failure), the actual `src/worker/index.ts` entrypoint spawned as a separate process, `HttpJudge0Client` authentication (`X-Auth-Token`) and payload limits over HTTP, Run/Submit persistence, hidden-output redaction, startup sweep of a stale `RUNNING` submission, and `StudentProgress` semantics. Judge0 responses in that suite come from a local mock HTTP contract server, so this is not a real Judge0 CE execution test.
- Prisma schema validates; migration `20261220120000_phase4_submissions_and_progress` is applied and `prisma migrate status` reports 4 migrations with the database schema up to date. The migration adds `SubmissionStatus`, `Submission` (including `startedAt`), `SubmissionResult`, and `StudentProgress` plus SQL checks for source/custom-input rules, metrics, timelines, result ordering, progress status/attempts, and accepted/solved consistency.
- Seed runs successfully and remains idempotent. The published problem `Sum of Digits` now has Python, C, C++, Java, and JavaScript starter templates; no fake submissions or progress rows are seeded. Existing passwords are preserved.
- Student workspace pages/APIs are live from PostgreSQL: dashboard stats/deadlines/difficulty progress/recent activity, problem list/detail with progress filters and pagination, targeted assignments list/detail, enrolled labs, own submission history/detail, and Monaco workspace with language templates, visible samples, custom input, polling, verdicts, and responsive tabs.
- Resizable desktop panels are implemented in `src/components/student/workspace.tsx` with clamped split math in `src/lib/workspace-split.ts`: pointer drag, an ARIA `separator` with Left/Right arrow (5% steps), Home/End bounds (30%–70%), and double-click reset; mobile layouts keep the Problem/Code/Results tabs. Unit tests cover the split helpers (3 tests) and the smoke test verifies workspace rendering.
- Security and execution rules are covered by unit/integration tests: workspace queries filter hidden tests at the Prisma query level; hidden `SubmissionResult` rows store no stdout/stderr; student DTOs expose only order/verdict/time/memory for hidden results; students cannot read another student's submission (404); assignment access/window checks enforce `409 ASSIGNMENT_NOT_OPEN`/`ASSIGNMENT_CLOSED`; Run/Submit guard CSRF, JSON content type, source/custom-input sizes, per-user rate limits (`429 RATE_LIMITED` with `Retry-After`), queue failure (`503 SUBMISSION_QUEUE_UNAVAILABLE`), and injectable Judge0 clients.
- Worker tests cover idempotent submission claiming, retry reset, stale `RUNNING` sweep, run-only progress exclusion, wrong-answer `ATTEMPTED`, first-accept `SOLVED`, preserving `SOLVED` after later failures, repeated-accept attempt/accepted counters, and `RUNTIME_ERROR`/`TIME_LIMIT_EXCEEDED`/`MEMORY_LIMIT_EXCEEDED` outcomes with hidden outputs discarded.
- Judge0 CE contract review against upstream `v1.13.1` source confirmed the Compose environment names (`AUTHN_TOKEN` with default `X-Auth-Token`, `REDIS_PASSWORD`, `POSTGRES_*`, `ENABLE_NETWORK`, `COUNT`, `INTERVAL`, `RAILS_ENV`, `JUDGE0_TELEMETRY_ENABLE`, `MAX_QUEUE_SIZE`, `ENABLE_CALLBACKS`, `ENABLE_BATCHED_SUBMISSIONS`). Compose now sets `MAX_CPU_TIME_LIMIT=30`, `MAX_WALL_TIME_LIMIT=60`, and `MAX_MEMORY_LIMIT=1048576` on both Judge0 services to match application validation bounds, and the client clamps memory to Judge0's 2048 KB minimum (unit-tested); these Compose settings were statically configured in Phase 4 and their `/config_info` values were confirmed at runtime on Docker Desktop/WSL2 on 2026-12-26 (real Isolate execution remains blocked there; see Phase 7 below). Known Judge0 CE 1.13.1 limitation: status 5 is only Time Limit Exceeded, and isolate cgroup OOM kills are mapped to Runtime Error (status 12); there is no distinct memory-exceeded status, so real memory-violation submissions surface as `RUNTIME_ERROR` while the internal `MEMORY_LIMIT_EXCEEDED` mapping remains defensive.
- HTTP smoke test (`npm run smoke`) passes 35 checks against the production server, adding Phase 4 student dashboard/problems/assignments/labs/submissions pages and APIs, workspace rendering and hidden-test leakage checks, Run/Submit CSRF/content-type/validation/404 guards, and the queue-unavailable fallback. Throwaway submissions/results/progress and rate-limit keys are removed in cleanup. Live execution through Judge0 (`SMOKE_LIVE_EXECUTION=true`) is prepared but could not be run locally.
- Unavailable local checks: Docker/WSL/virtualization and the Docker CLI are not installed in this environment, so Docker image builds (`docker/web.Dockerfile`, `docker/worker.Dockerfile`), full Compose stack startup (web, worker, PostgreSQL, Redis 7, Judge0 CE server/worker/db/redis), container health checks, and real Judge0 CE execution — including Run/Submit verdicts for Python, C, C++, Java, and JavaScript, isolate sandbox/network restrictions, and real resource limits — remain unexecuted and must be verified on a Docker-capable host. The default local Redis listener (port 6379) is 3.0.504, below BullMQ's Redis 5+ minimum, so the default test/smoke paths use injected fakes and the `503 SUBMISSION_QUEUE_UNAVAILABLE` fallback; the temporary Redis 7.4.11 run above verified Redis/BullMQ only.
- Docker deployment and verification runbook prepared at [`docs/docker-verification.md`](docker-verification.md): environment/secrets, image builds, Compose startup, health, migrations/seed, Judge0 internals, network isolation, five-language Run/Submit verification, hidden-test redaction, execution limits, validation/rate limits, cleanup/troubleshooting, and worker recovery. At the time of Phase 4 it had not been executed on a native Linux host; subsequent Phase 7 Docker Desktop/WSL2 runtime evidence and the remaining native-Linux/Judge0 blockers are recorded in that document (sections 12.4–12.6).
- Phase 5 was subsequently approved and implemented after this phase (see below).

## Phase 5 — Automatic Grading, Assignment Evaluation, and Progress

**Status:** Complete — verified locally 2026-12-23; live Docker/Judge0 CE validation remains pending on a native Linux Docker host.

**Goal:** Assignment submissions become trustworthy scores with an auditable evaluation workflow.

Deliverables:

- Automatic question grading based on accepted submissions.
- Deadline enforcement and configurable late penalty.
- Assignment grade recalculation on submission and deadline changes.
- Teacher gradebook: auto score, final score, feedback, late status, not-submitted list, and manual review.
- Marks adjustment with required reason and audit history.
- Student assignment detail, question completion, marks, and feedback.
- Progress tracking by difficulty, daily activity, acceptance rate, and streaks.
- Teacher CSV/PDF export for lab performance and assignment results.
- Tests for late policy, grade recalculations, and mark-adjustment permissions.

Acceptance criteria:

- Scores are derived from real accepted submissions and assignment policies.
- Teachers cannot alter marks outside their lab.
- Every manual adjustment is attributable and auditable.
- Late submissions follow the assignment’s configured policy.
- A student can never modify marks or see another student’s grade.

Verification summary:

- `npm run typecheck` and `npm run lint` pass cleanly; Prisma schema validates and all five migrations are applied (`20261222120000_phase5_grading_and_evaluation` adds `GradeStatus`, `AssignmentGrade`, `QuestionGrade`, and append-only `MarksAdjustment` with uniqueness, non-negative score, target XOR, finalized-grade, and trimmed-reason checks).
- Unit tests pass: 20 files / 194 tests. Integration tests pass: 23 files passed / 1 skipped (24 files), 105 tests passed / 2 skipped (107 tests) against PostgreSQL with the live Redis/BullMQ suite skipping unless `LIVE_BULLMQ_REDIS_URL` is set. Production build (`npm run build`) passes.
- Seed runs idempotently and seeds no fake submissions, progress, grades, or adjustments. Teacher submission review, gradebook, analytics, and CSV/PDF export pages/APIs are backed by PostgreSQL and scoped to the active lab; cross-lab resources and cross-student comparisons return `404`.
- Automatic grading uses accepted non-run-only assignment submissions, prefers the earliest on-time accepted submission, applies `floor(points × (100 − latePenaltyPercent) / 100)` for late accepted submissions only when late submission is allowed, and fails question removal with `409 QUESTION_HAS_GRADES` when grades/submissions exist. Recalculation runs in the judge verdict transaction and after deadline/late-policy/question changes under advisory locks, preserving `REVIEWED` grades unless an audited Super Admin override is used.
- Manual marks adjustments are append-only `MarksAdjustment` rows with required reasons and matching `AuditLog` entries containing previous/updated marks, reason, actor, and timestamp; finalized teacher changes fail with `409 GRADE_FINALIZED`, while audited Super Admin overrides require `overrideReason`. Grading mutations enforce same-origin/JSON, Zod/UUID validation, and per-actor rate limits with `Retry-After`.
- Student evaluation pages/APIs expose only the authenticated student’s own targeted published assignment records; marks, question scores, and feedback stay hidden until `REVIEWED`, and internal adjustment reasons/actor IDs are never projected. Analysis and exports are DB-backed and lab-scoped, with CSV UTF-8 BOM/formula protection and a dependency-free Helvetica PDF generator.
- HTTP smoke test (`npm run smoke`) passes 38 checks against the production build, covering Phase 5 teacher review/recalculate/adjust/feedback/finalize/export, finalized-grade lock, audited Super Admin override, student own-record privacy and hidden-test/internal-note redaction, and throwaway Phase 5 cleanup. Local Redis 3.0.504 on `127.0.0.1:6379` satisfied health; live Docker/Compose and Judge0 CE runtime validation remain pending on a native Linux Docker host (partial Windows/WSL2 evidence in [`docker-verification.md`](docker-verification.md)).
- Remaining infrastructure dependency: native Linux Docker host for full Compose stack startup, Judge0 CE Isolate execution, and five-language Run/Submit verification. Phase 6 was subsequently approved and implemented (see below).

## Phase 6 — Leaderboards, Analytics, Notifications, Search, and Reports

**Status:** Complete — verified locally 2026-12-24; live Docker/Judge0 CE validation remains pending on a native Linux Docker host.

**Goal:** The platform becomes operationally useful at college scale.

Deliverables:

- College, department, lab, weekly, monthly, and all-time leaderboards.
- Student rank display and rank snapshots.
- Difficulty-weighted points, assignment points, and consistency scoring with configurable weights.
- Admin analytics: department performance, lab performance, rankings, completion, submission trends, weekly/monthly activity.
- Teacher analytics scoped to their lab.
- In-app notifications, unread counts, announcement fan-out, and deadline reminders.
- Global search with role-scoped results.
- CSV and PDF reports for admin and teacher scopes.
- Recharts dashboards backed by real aggregate queries.
- Cache invalidation and scheduled snapshot jobs.

Acceptance criteria:

- Leaderboard formula tests pass and rankings match calculated data.
- Weekly/monthly windows use the configured timezone.
- Notifications deduplicate reminders.
- Search never returns content outside the viewer’s scope.
- Export files contain only authorized data and are safe from CSV formula injection.
- No chart, card, or report uses fake or hard-coded values.

Verification summary:

- Local verification passed: `npm run lint` clean, `npm run typecheck` clean, `npm run test:unit` 24 files / 222 tests passed, `npm run test:integration` 28 passed + 1 skipped files (29) / 127 passed + 2 skipped tests (129) against PostgreSQL 17 (embedded 127.0.0.1:5433), `npx prisma validate` valid, `npx prisma migrate status` six migrations applied and schema up to date, `npm run db:seed` run twice idempotently, `npm run build` production build succeeded, and `npm run smoke` passed 43 checks against the production server. The skipped integration file/tests are the opt-in live Redis 5+/BullMQ suite (`bullmq-live.test.ts`, requires `LIVE_BULLMQ_REDIS_URL`); Phase 6 services are covered by the default integration suite.
- Database: migration `20261223120000_phase6_leaderboards_notifications` adds `LeaderboardScope` (`COLLEGE|DEPARTMENT|LAB`), `LeaderboardPeriod` (`ALL_TIME|WEEKLY|MONTHLY`), `NotificationType` (`DEADLINE|ANNOUNCEMENT|GRADE|SUBMISSION|SYSTEM`), `Leaderboard` snapshots (unique per scope/scopeId/period/periodKey/studentId, rank index, student index) and `Notification` (global unique `dedupeKey`, owner/read indexes, internal-link and non-empty-key checks). The seed adds no fake notifications, snapshots, or weights.
- Leaderboards: `/admin/leaderboards` + `/api/v1/admin/leaderboards` (all scopes/periods/options), `/teacher/leaderboard` + `/api/v1/teacher/leaderboard` (default active lab, college allowed, cross-lab `404`), and `/student/leaderboard` + `/api/v1/student/leaderboard` (college, own department, actively enrolled labs only; cross-department/cross-lab `404`; missing lab `scopeId` `422`; `ownEntry`/`isCurrentStudent` highlighting). Scoring uses unique solved non-run problems per period (Easy 10 / Medium 25 / Hard 50 defaults), graded assignment contribution `round((finalScore / totalMarks) × 50)` capped at 500 per period, consistency = capped current streak + capped active days (30-day caps), tie-breakers points, hard solved, medium solved, acceptance rate, earliest last accepted submission, student ID. `leaderboard.weights` in `SystemSetting` is configurable with validation/audit via `PUT /api/v1/admin/leaderboards/weights` (UI on `/admin/settings` `#leaderboard-weights`) and explicit rebuilds via `POST /api/v1/admin/leaderboards/rebuild` (audited `LEADERBOARDS_REBUILT`). Weekly/monthly windows use ISO-week/calendar-month boundaries in `college.timezone` with `Asia/Kolkata` fallback; tests cover window boundaries and timezone drift.
- Snapshots/cache/jobs: snapshots include all non-deleted students in scope (including zero-point students) and are lazily rebuilt when missing/stale/dirty, rebuilt after relevant mutations/submission verdicts/grades/admin updates, and rebuilt periodically by the worker (`LEADERBOARD_REBUILD_INTERVAL_MS`, default 300000 ms). Redis leaderboard views use a 30-second TTL with dirty marker and best-effort invalidation; PostgreSQL remains the source of truth. Worker notification job (`NOTIFICATION_JOB_INTERVAL_MS`, default 60000 ms) fans out due announcements and creates deduplicated 24h/1h deadline reminders for active enrolled targeted students with incomplete questions.
- Analytics: the Phase 2 admin analytics placeholder is replaced by live aggregates in `/admin/analytics` and `/api/v1/admin/analytics` (college rankings all-time/weekly/monthly, 30-day submission/accepted trends, weekly/monthly activity in college timezone, department performance with completion/average percentage, lab performance, and existing counts). `/teacher/analytics` and `/api/v1/teacher/analytics` add 30-day lab trends, weekly/monthly activity, and lab leaderboard snapshots. Recharts line/bar charts render only PostgreSQL-derived series; no hard-coded chart/card values.
- Notifications/search: `/notifications` and `/api/v1/notifications` support pagination, `unreadOnly`, `/unread-count`, mark-one-read (idempotent, foreign/malformed IDs `404`), and `/read-all`; mutations enforce same-origin checks, and the topbar bell shows live unread counts. Announcement create/update fans out notifications transactionally to active targeted users with unique dedupe keys; the worker repeats fan-out idempotently and adds deduplicated deadline reminders. `/search` and `/api/v1/search` return only role-appropriate non-empty groups (admin: students/teachers/departments/labs/assignments/problems/announcements; teacher: lab students/assignments/problems/announcements; student: targeted published assignments/problems/enrolled labs/announcements); draft/untargeted/out-of-scope/hidden-test content is excluded, and tests assert hidden tokens return zero results.
- Reports: `GET /api/v1/admin/reports` (`leaderboard`, `department-performance`, `lab-performance`, `analytics-summary` in CSV/PDF; scope/period aware; unknown scope `404`; audited `ADMIN_REPORT_EXPORTED`) and `GET /api/v1/teacher/reports` (`leaderboard`, `lab-performance`, `assignment-results` in CSV/PDF; lab-scoped; cross-lab/unknown assignment `404`; audited `TEACHER_REPORT_EXPORTED`, `LAB_PERFORMANCE_EXPORTED`, or `ASSIGNMENT_RESULTS_EXPORTED`). CSV uses UTF-8 BOM + formula-injection neutralization, PDF uses the dependency-free Helvetica/ASCII generator, responses set attachment/nosniff/private no-store headers, and hidden tests are never exported. UI: `/admin/reports`, export links on `/teacher/leaderboard` and `/teacher/analytics`; there is no separate teacher reports page.
- Security/authorization: server-side role and resource scoping is enforced for every Phase 6 page/API; cross-role denials return `403`, out-of-scope tenant resources return `404`, invalid inputs `422`, CSRF origin failures `403` on notification mutations and admin mutations, and admin weight/rebuild/report actions write audit entries. Smoke tests cover anonymous redirects/401s, admin/teacher/student pages and APIs, cross-scope denials, CSV/PDF headers/BOM/content, hidden-test leakage checks, notification ownership and read/read-all flows, and cleanup of throwaway notifications/snapshots/weights/audit rows.
- Infrastructure limitations (honest status): live Docker/Compose stack startup and real Judge0 CE five-language execution remain unverified on a native Linux Docker host (partial Windows 11 + WSL2 record and WSL2 Isolate blocker in [`docker-verification.md`](docker-verification.md)); no Phase 6 runtime/sandbox/resource-limit claims are made. Local Redis on `127.0.0.1:6379` is 3.0.504, below BullMQ's Redis 5+ requirement, so the smoke test exercises the `503 SUBMISSION_QUEUE_UNAVAILABLE` fallback and the opt-in live BullMQ suite is skipped; the worker's Phase 6 maintenance timers were not executed against a Redis 5+ server in this phase (the underlying rebuild/notification services are covered by integration tests). A Redis 7+ server is required in Docker/CI or the worker deployment for real BullMQ/job operation.
- Phase 7 was subsequently approved and implemented; see below.

## Phase 7 — Security Hardening, Performance, Accessibility, and Deployment

**Goal:** Production readiness.

**Status:** Implemented and verified locally plus Docker Desktop/WSL2 runtime verification on 2026-12-26 — **INCOMPLETE / not marked complete**. Local lint, typecheck, unit/integration/E2E/smoke, security/accessibility/performance checks, static Compose validation, local PostgreSQL backup/restore drill, dependency audit (0 vulnerabilities after verified overrides), and Docker Desktop/WSL2 runtime checks (clean image build, base/prod stack health, Caddy localhost HTTPS/secure cookies/header overwrite, Docker-mode smoke/backup-restore) passed. Clean **native Linux** Docker/Compose production deployment and real Judge0 CE sandbox/five-language/resource-limit verification remain blocked (no native Linux Docker Engine host; Judge0 Isolate fails on WSL2 cgroup/`/box` with status `13 Internal Error`), and Judge0 `/workers` availability reported `available: 0` despite running Resque workers. Explicit approval is required after the native Linux and Judge0 blocked items are executed.

Deliverables:

- Full IDOR/permission test matrix.
- Hidden-test leakage tests on every student-facing response.
- CSRF/origin tests, XSS sanitization tests, login lockout, and rate-limit tests.
- CSP, security headers, secure cookies, and environment validation audit.
- Database index review and query-plan review for dashboards, submissions, and leaderboards.
- Load test for submission queue and dashboard queries.
- Responsive QA across mobile, tablet, laptop, and desktop.
- Accessibility pass: keyboard navigation, focus management, labels, contrast, reduced motion.
- Docker production images for web and worker.
- Docker Compose deployment with isolated Judge0, health checks, backups, and restore instructions.
- Complete README, `.env.example`, migration instructions, seed instructions, demo accounts, and operational runbook.
- Final acceptance test of all three roles and the complete student-to-submission-to-grade flow.

Acceptance criteria:

- Lint, typecheck, unit, integration, and E2E suites pass.
- A clean Docker deployment starts successfully.
- Security checklist is complete with no known critical/high findings.
- README allows a new developer to run the system without tribal knowledge.
- The final platform uses PostgreSQL for every dashboard statistic and workflow.

Implementation and verification summary (2026-12-25; runtime/audit update 2026-12-26):

- **Security hardening:** nonce-based CSP with `script-src 'self' 'nonce-…' 'strict-dynamic'`, no third-party origins, strict API CSP, static security headers including HSTS (`src/lib/security/headers.ts`, `next.config.ts`, `src/proxy.ts`); production env validation rejecting non-HTTPS `NEXTAUTH_URL` (except loopback-only `ALLOW_INSECURE_LOCAL_HTTP=true`, forced false by prod overlay), placeholder/low-entropy secrets and Judge0 token, and default/weak DB passwords (`src/env.ts`); HTTPS-derived secure cookies (`src/server/auth/auth-options.ts`); hardened `getClientIp()` preferring `X-Real-IP` else the last `X-Forwarded-For` entry (`src/server/api/request.ts`); Caddy overwrites `X-Real-IP`/`X-Forwarded-Proto`. Root overrides `dompurify@3.5.2`, `deepmerge-ts@8.0.3`, and `effect@3.22.6` resolved the monaco/DOMPurify and Prisma CLI advisories; on 2026-12-26 `npm audit` reported **0 vulnerabilities** (0 critical/high/moderate/low/info). Prisma validate/generate/migrate status/migrate deploy, full suites, and fresh images were re-verified after the overrides; residual compatibility risk of forcing transitive Prisma tooling versions is documented in [`security.md`](security.md). Runtime verification also caught and fixed a missing `JUDGE0_AUTH_TOKEN` on `web` (production env validation/health failed) and upstream Judge0 startup secret dumping (patched read-only startup scripts suppress the env dump; fresh logs contain 0 secret matches). No known critical/high findings remain; native Linux/Judge0 runtime security verification is still pending.
- **Security/audit tests:** `tests/unit/security-hardening.test.ts` (15 tests: CSP/headers, env validation, secure cookies, unsafe-HTML-sink scan, mutating route-wrapper CSRF scan); `tests/unit/worker-health.test.ts` (3 tests); `tests/integration/security-audit.test.ts` (5 tests: hidden-test sentinel redaction + cross-student/cross-lab IDOR, role boundary + teacher cross-lab 404s, CSRF/JSON wrapper matrix, literal XSS storage + unsafe notification-link rejection, spoofed proxy-header IP/rate-limit/lockout). Evidence and residual gaps are in [`security.md`](security.md).
- **E2E/accessibility/responsive:** Playwright (`@playwright/test`) + `@axe-core/playwright` with production build, role storage-state setup, real worker code, test PostgreSQL/Redis, and `scripts/mock-judge0.ts` (plumbing only). `tests/e2e/` covers auth/RBAC, full student run/submit → teacher adjust/finalize → student final-grade flow, nonce CSP/security headers/CSRF/cookie flags, WCAG 2.1 AA axe scans (light/dark), keyboard skip link/login labels/split-pane/reduced motion, and responsive tablet/laptop/desktop/Pixel 7 + keyboard-sized viewport checks (**26 tests passed**; final re-run 26/26 on 2026-12-26 after dependency overrides). Accessibility fixes: darker/more contrast-safe color tokens (including lightened dark-mode `--primary`), `text-warning`/`text-destructive-strong` usage, unambiguous account-menu accessible name, keyboard-focusable table scroll regions. Details and limitations (axe is not full WCAG proof; Monaco subtree excluded from scans) are in [`accessibility.md`](accessibility.md).
- **Performance/index review:** `scripts/query-plan-review.ts` (`npm run perf:query-plan`) ran 37 `EXPLAIN (ANALYZE, BUFFERS)` queries on a synthetic 2,500-student / 200-problem / 120,000-submission dataset. Exactly one index was added via migration `20261225120000_phase7_submission_timeline_index`: `Submission_submittedAt_id_idx` on `Submission(submittedAt, id)`; the teacher lab-scoped submission page changed from Seq Scan + Sort (`14.511 ms` baseline review; `55.28 ms` initial capture) to index-backed limit (`0.329 ms` final review; `0.62 ms` initial capture). Full-scan counts and leaderboard rebuild aggregates were intentionally left unindexed; no speculative indexes were added. Application changes: admin analytics aggregates moved into parameterized PostgreSQL SQL; leaderboards load large tables flat with raw SQL and join small lookups in memory; concurrent stale leaderboard rebuilds coalesce per scope and rebuild all periods in one pass; cached timezone formatter in `localDateKey`. `npm run perf:load`: 15 s run 784 requests, 0 errors, 51.49 rps, p50 129.22 ms/p95 417.03 ms; 35 s run 1,630 requests, 0 errors, p95 415.90 ms (single 4.49 s tail outlier recorded). `npm run perf:queue` (dedicated test DB, WSL Redis 8 DB 14, mock Judge0, concurrency 8): 100 jobs, 6,509 ms wall, 15.36 jobs/s, 100/100 `ACCEPTED` with all tests, queue completed 100/failed 0, worker health `ok` — plumbing benchmark only, not Judge0 execution evidence. Measurements are not native Linux/production-hardware SLAs; no load test was run through Caddy/TLS. Recording: [`performance.md`](performance.md).
- **Deployment/operations hardening:** `docker-compose.yml` hardened in place (existing images/topology preserved): `POSTGRES_PASSWORD` required with no default, `web` bound to `127.0.0.1:${APP_PORT:-3000}:3000`, `ALLOW_INSECURE_LOCAL_HTTP` passed, `JUDGE0_AUTH_TOKEN` passed to both `web` and `worker`, worker loopback `/health` (`src/worker/health.ts`, default port 3001, queue/liveness metadata only) with Compose healthcheck, `judge0-server` Puma TCP healthcheck, and read-only patched Judge0 startup scripts (`docker/judge0-server.sh`, `docker/judge0-worker.sh`) suppressing secret env dump. New `docker-compose.prod.yml` + `docker/Caddyfile` add Caddy TLS termination on 80/443, remove `web`'s host port via `ports: !override []` (Compose v2.24.4+), require an `https://` `NEXTAUTH_URL`/`APP_DOMAIN`, force `ALLOW_INSECURE_LOCAL_HTTP=false`, add HSTS/remove `Server`, and overwrite `X-Real-IP`/`X-Forwarded-Proto`. `docker compose config -q` passed statically for base and prod overlay. Runtime verification on Windows 11 + Docker Desktop/WSL2 (2026-12-26, **not native Linux**): fresh `web`/`migrate`/`worker` image build; base stack `migrate` exited 0 and all healthchecks (incl. `web`, `worker`, `judge0-server`) healthy; `web`/`worker` non-root/not privileged, Judge0 privileged; only base `web` publishes loopback 3000; Judge0 not host-published; internal `judge0` network; `web` cannot resolve/reach Judge0 while `worker` resolves Judge0/postgres/redis; Judge0 auth/config/`enable_network` rejection/Redis auth passed; Docker-mode smoke 43 checks passed; Docker-mode backup/restore drill passed; production overlay served Caddy localhost HTTPS with HTTP 308→HTTPS, HSTS, nonce CSP, `__Host-`/`__Secure-` Secure HttpOnly cookies, `web` unpublished, spoofed forwarding headers ignored, and host access to `web:3000`/Judge0 `2358` blocked. Judge0 startup secret dump suppressed (0 secret matches in fresh logs). **Still blocked:** native Linux deployment, public-DNS/ACME certificate issuance (localhost internal CA only), and real Judge0 CE Isolate execution (see below).
- **Judge0 CE execution verification (Docker Desktop/WSL2):** Direct authenticated five-language probes via Compose `worker` against Judge0 CE 1.13.1 all returned HTTP 201 then status `13 Internal Error` with missing `/box/script.py`, `/box/main.c`, `/box/main.cpp`, `/box/Main.java`, and `/box/script.js`. Logs showed `Failed to create control group /sys/fs/cgroup/memory/box-1/: No such file or directory`; WSL2 exposes cgroup v2 only and container cgroup v1 mount was denied. `GET /workers` returned queue `1.13.1` with `available: 0` (and `[]` before enqueue) while two Resque workers were running and consumed submissions — a `/workers` availability FAIL to recheck on native Linux. Real five-language execution, hidden-result redaction runtime proof, network/CPU/wall/memory/output limits, and worker recovery remain **BLOCKED** until a native Linux host is available.
- **Backups/restore:** `scripts/backup-postgres.sh` performs compressed custom-format `pg_dump` (`--no-owner --no-privileges`), validates with `pg_restore --list`, writes SHA-256 checksum, applies restrictive permissions (`umask 077`), and prunes archives older than `BACKUP_RETENTION_DAYS` (default **14 days**, always keeping newest); supports local and `--docker` modes. `scripts/restore-postgres.sh` verifies checksum/archive, restores with `--exit-on-error` (optional `--clean`), and prints verification row counts. Local PostgreSQL 18.7 WSL restore drill on 2026-12-25: backup `college_code_hub_20261225T075044Z.dump` (223,077 bytes), SHA-256 OK, restored counts matched source (`migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`), `Submission_submittedAt_id_idx` present, `--clean` restore passed, `prisma migrate status` 7 migrations/up to date. **Docker/Compose-mode drill on Docker Desktop/WSL2 (2026-12-26):** backup `college_code_hub_20261226T052610Z.dump` (116,039 bytes), SHA-256 OK, fresh `college_code_hub_restore` counts matched source, index present, 7 migrations, 2 hidden tests preserved, `--clean` restore passed, retention pruning removed a synthetic 2020 archive, `prisma migrate status` up to date; Docker mode validates archives via container `pg_restore --list`. Native Linux repeat still required. Procedures/retention/upgrades/incidents: [`production-operations.md`](production-operations.md).
- **Documentation/CI:** README, `.env.example`, `docs/architecture.md`, `docs/database.md`, `docs/docker-verification.md`, `docs/roadmap.md`, `docs/security.md`, `docs/performance.md`, `docs/accessibility.md`, and `docs/production-operations.md` updated (including 2026-12-26 Docker Desktop/WSL2 evidence, resolved dependency audit, Judge0 startup secret-dump fix, and native-Linux/Judge0 blockers). `.github/workflows/ci.yml` adds Phase 7 env values, live BullMQ Redis DB, and a separate `e2e` job installing Playwright Chromium and running `npm run test:e2e` with report artifact upload on failure.
- **Local verification counts (post-override re-runs, 2026-12-26):** `npm run lint` clean (0 warnings); `npm run typecheck` clean; `npm run build` clean; `npm run test:unit` **26 files / 240 tests** passed; `npm run test:integration` with WSL Redis 8 (`REDIS_URL=redis://127.0.0.1:6380`, `LIVE_BULLMQ_REDIS_URL=redis://127.0.0.1:6380/15`) **30 files / 134 tests** passed, 0 skipped; `npm run test:e2e` **26 tests** passed; local `npm run smoke` **43 checks** passed; Docker-mode `npm run smoke` **43 checks** passed against Compose stack; `npm audit` **0 vulnerabilities**; `npx prisma validate` valid; `npx prisma generate` Prisma Client v6.19.3; `npx prisma migrate status` 7 migrations up to date and `npx prisma migrate deploy` no pending migrations. Test DBs and local services: embedded PostgreSQL 17 on 127.0.0.1:5433, WSL Redis 8 on 127.0.0.1:6380, WSL PostgreSQL 18.7 drill server on 127.0.0.1:55432. Docker runtime evidence is on Docker Desktop/WSL2 (server 29.10.2, Linux containers, kernel `6.18.58.1-microsoft-standard-WSL2`, Compose v5.8.1), not native Linux.
- **Acceptance criteria status:**
  - Lint/typecheck/unit/integration/E2E pass locally — **MET** (post-override re-runs 2026-12-26).
  - Clean Docker deployment starts successfully — **PARTIALLY MET (Docker Desktop/WSL2) / NOT MET for acceptance**: clean build and base/prod stack startup, healthchecks, Caddy localhost HTTPS, secure cookies, header overwrite, Docker-mode smoke/backup-restore passed on Docker Desktop/WSL2; **native Linux Docker Engine deployment, public-DNS/ACME TLS, and real Judge0 CE Isolate five-language/sandbox/resource-limit/worker-recovery checks remain blocked** ([`docker-verification.md`](docker-verification.md) sections 12.4–12.5). `/workers` returned `available: 0` despite running Resque workers.
  - Security checklist complete with no known critical/high findings — **MET for dependency audit/automated security controls**: `npm audit` 0 vulnerabilities; overrides verified across Prisma tooling, suites, and images; no known critical/high findings; CSP/headers/cookies/RBAC/CSRF/XSS/hidden-test redaction/rate-limit controls verified locally (and TLS/cookie/header-overwrite runtime on Docker Desktop/WSL2). Residual override-compatibility risk documented; Judge0 sandbox/native-Linux runtime security proof remains blocked.
  - README allows a new developer to run the system without tribal knowledge — **MET locally**, with documented Docker/native-Linux/Judge0 blocked steps and seed/demo instructions.
  - Final platform uses PostgreSQL for every dashboard statistic and workflow — **MET** (analytics/leaderboards remain PostgreSQL-backed; Redis caches/dirty markers only).
- **Honest overall status:** Phase 7 is **not complete** and must not be represented as production-ready until the native Linux Docker/Compose deployment, public ACME TLS, Judge0 `/workers` availability, and real Judge0 CE sandbox/five-language/resource-limit/hidden-result/worker-recovery verification in [`docker-verification.md`](docker-verification.md) section 12.5 are executed and recorded on a native Linux Docker Engine host (and the full suites/load/backup-restore repeated there). Docker Desktop/WSL2 evidence in section 12.4 is partial runtime evidence only. The historical Windows 11 + WSL2 Phase 4 record remains preserved in section 11 of that document.

## Cross-Phase Definition of Done

Every phase must include:

1. Prisma migration(s), not manual schema edits.
2. Server-side authorization checks for new resources.
3. Zod validation for every mutation.
4. Loading, empty, and error states for new screens.
5. Unit/integration tests for critical logic.
6. Seed data updates where needed.
7. No hard-coded business metrics.
8. A short verification report with commands and results.

## Working Agreement

After architecture approval, implementation starts with Phase 1 only. Each subsequent phase will be built on top of the previous working slice. If a dependency or deployment constraint changes the plan, it will be raised before changing the architecture.
