# College Code Hub — Architecture Proposal

> Status: **approved (Phase 0 complete)**. Phases 1–3 are implemented and verified; Phases 4–7 have not started. See `docs/roadmap.md` for phase gates and verification notes.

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

1. A physical lab has exactly **one primary teacher**, and a teacher can be primary for **at most one lab**.
2. Departments, batches, semesters, and labs are independent entities.
3. Teachers only access their own lab and its students.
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

The deployment target is confirmed as **Docker Compose on a single Linux/Docker host**. Phase 1 provides the `web`, `postgres`, and one-shot `migrate` services in `docker-compose.yml` and PostgreSQL/Redis development services in `docker-compose.dev.yml`. The `worker` and Judge0 services arrive with Phase 4. The web app must **not** be deployed to a Vercel-only environment unless Judge0 is hosted separately on a Docker-capable server.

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

**Code run/submission**

1. Student clicks Run or Submit.
2. API checks access, assignment deadline, rate limit, and source size.
3. API creates a `Submission` row with status `PENDING`.
4. API enqueues a BullMQ job containing only the submission ID.
5. Worker loads test cases server-side and calls Judge0.
6. Worker stores `SubmissionResult` rows and the final verdict.
7. Worker updates progress, grade, and leaderboard invalidation.
8. Client polls the submission endpoint until it reaches a terminal state.

**Assignment reminder**

1. A repeatable worker job checks upcoming deadlines.
2. It finds enrolled, targeted students who have not completed the assignment.
3. It inserts deduplicated in-app notifications for the 24-hour and 1-hour reminders.

---

## 4. Lab-Centric Domain Model

A **department** is academic. A **lab** is physical. They are not the same entity.

- Students have a department, current semester, and batch.
- Labs have a code, room, capacity, status, and schedule.
- Students are enrolled in labs independently through `LabEnrollment`.
- A lab can serve batches from different departments.
- A batch can be linked to a lab through `LabBatch`; this creates or updates student enrollments.
- A student may be enrolled in more than one lab, but each assignment is owned by exactly one lab.

### One teacher per lab

`TeacherLabAssignment` is the canonical link between a teacher and a lab:

- PostgreSQL partial unique indexes enforce:
  - at most one active assignment per lab;
  - at most one active assignment per teacher.
- A lab in `ACTIVE` status must have exactly one active teacher assignment. This is enforced transactionally when a lab is activated and covered by integration tests.
- A lab can exist in `DRAFT` while the super admin is setting it up, but it is not visible to students or usable for assignments.
- Changing a lab teacher closes the old assignment (`unassignedAt`) and creates a new one in one transaction.
- Teacher lab access is always derived from the active assignment, never from a client-supplied `labId`.

### Assignment ownership

Every assignment has:

- `labId` — the lab that owns it.
- `createdById` — the user who created it.
- Optional batch targeting through `AssignmentBatch`.

Teachers can manage assignments for their own lab only. Super admins can manage any lab and can override/extend assignments. All overrides are audited.

Phase 3 implementation details:

- Service modules live under `src/server/services/teaching/` (`shared.ts` for scope resolution, audit logging, readiness/locks, and overrides; `problems.ts`; `assignments.ts`; `workspace.ts`) plus `src/server/services/student/assignments.ts`.
- Teacher mutations never accept a client-supplied `labId`; the owning lab is resolved from the active `TeacherLabAssignment`. Cross-lab resources return `404`, and teachers without an active lab receive `403 NO_ACTIVE_LAB`.
- Assignment and problem publication require readiness checks (assignment question present, future deadline, starter template, visible and hidden tests, valid execution limits). Once published, assignments are immutable to teachers; problems and test cases are immutable once the problem is published/archived or used in a published assignment; archived content is read-only. Draft assignment and draft unused problem deletion is allowed; otherwise archive is used.
- Super-admin overrides of locked content require a recorded `overrideReason` and write audit entries such as `ASSIGNMENT_OVERRIDE_UPDATED`, `PROBLEM_OVERRIDE_UPDATED`, and question/test-case override actions. Teacher requests carrying an override reason are rejected.
- Student assignment endpoints restrict results to published assignments in labs with active enrollment and matching batch targeting (empty targeting means the whole lab). Hidden test cases are filtered at the query level and only a hidden-test count is exposed.
- Phase 3 pages for submissions and grading explicitly report those workflows as unavailable until Phases 4–5; no synthetic counts are displayed.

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
│  ├─ worker.Dockerfile        # Phase 4+
│  └─ judge0/                  # Phase 4+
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
| Adjust marks | Yes | Own lab only, with reason | Never |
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

### CSRF and session protection

- Mutating custom APIs require a same-origin `Origin` check and JSON content type.
- Auth.js endpoints retain their built-in CSRF protection.
- Cookies use `SameSite=Lax`, `HttpOnly`, and `Secure` in production.
- Private responses use `Cache-Control: private, no-store`.
- All state-changing admin/teacher actions are audited with actor, action, entity, before/after metadata, IP, and user agent.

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

### Leaderboard formula (initial)

Leaderboard snapshots use:

- Unique solved problems: Easy 10, Medium 25, Hard 50 points.
- Assignment points: each graded assignment contributes `(finalScore / totalMarks) × 50`, capped per period.
- Consistency points: current streak (capped) plus active days in the period.
- Total = coding points + assignment points + consistency points.

Tie-breakers: total points, hard solved, medium solved, acceptance rate, earliest last accepted submission.

Scopes: college, department, lab. Periods: all-time, monthly, weekly. Snapshots are recalculated periodically and after relevant events. The exact weights will live in a system setting so they can be tuned without code changes.

### Reports

- CSV exports for scoped student/assignment/submission data.
- PDF reports for assignment performance and lab performance.
- Exports apply the same authorization rules as the UI.
- CSV cells are sanitized against formula injection.
- Reports never include hidden test content.

---

## 10. UI/UX Direction

The reference images are treated as inspiration only. The visual identity, layout, and components will be original.

- Neutral slate/zinc surfaces, one primary accent, semantic success/warning/danger colors.
- Subtle borders and shadows; no excessive gradients or animations.
- Dark and light themes using shared CSS variables.
- Geist or Inter for UI; a monospace font for code.
- Role-specific sidebars:
  - **Student:** Dashboard, Problems, Assignments, Labs, Leaderboard, Submissions, Profile.
  - **Teacher:** Dashboard, My Lab, Students, Assignments, Question Bank, Submissions, Profile (Leaderboard in Phase 6).
  - **Super Admin:** Dashboard, Students, Teachers, Departments, Labs, Assignments, Problem Bank, Analytics, Announcements, Audit Logs, Settings.
- Top bar with global search, notifications, theme toggle, and account menu.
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

---

## 12. Testing and Operations

- **Unit tests:** scoring, leaderboard formula, permission policies, date/deadline logic, validators.
- **Integration tests:** auth, lab scoping, one-teacher-per-lab, enrollment, grading, hidden-test redaction, exports.
- **E2E tests:** super admin setup flow, teacher assignment flow, student run/submit flow, manual grading, leaderboard.
- **Security tests:** IDOR matrix, hidden-test leakage, CSRF origin checks, rate limits, mark tampering, XSS payloads.
- **CI:** lint, typecheck, unit tests, build, Prisma validation, and integration tests.
- **Observability:** structured logs, request IDs, health checks, worker metrics, error tracking integration point.
- **Backups:** scheduled PostgreSQL dumps plus volume snapshots; restore procedure documented.
- **Migrations:** every schema change is a committed migration; seed data is idempotent and development-only.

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
9. **PDF generation:** server-side React PDF; no headless browser.
10. **Academic data:** seeded demo data will use real database records, not hard-coded UI values.

---

## 14. Approval Gate

Architecture, database design, and phase plan were approved on 2026-12-19 with the instruction to proceed with **Phase 1 only** using Docker Compose.

- Phases 1–3 are implemented and verified (see `docs/roadmap.md`).
- Phase 4 has not started and requires explicit continuation approval.
