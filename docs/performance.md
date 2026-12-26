# Phase 7 Performance Review

This document records the index review, query-plan analysis, dashboard/API load test, and queue load test performed on 2026-12-25. All measurements were local and synthetic; they are evidence for the optimizations and index decision, not a production capacity guarantee.

## 1. Environment and dataset

| Item | Value |
| --- | --- |
| Host | Windows 11 + WSL2; Node.js v24.0.0 / npm 11.3.0 |
| PostgreSQL | Embedded PostgreSQL 17 on `127.0.0.1:5433` (local CLI tooling and hosted test setup); restore drill used PostgreSQL 18 in WSL |
| Redis | Redis 8.0.5 in WSL Ubuntu on `127.0.0.1:6380` (app queue, rate limits, tests, load runs) |
| Synthetic scale | 2,500 students, 200 problems, 120,000 submissions, 40,000 results, 50,000 progress rows, 100,000 grades, 10,000 leaderboard rows, 25,000 notifications, 20,000 audit logs |
| Review tool | `npm run perf:query-plan` (`scripts/query-plan-review.ts`), `EXPLAIN (ANALYZE, BUFFERS)` on 37 representative queries |
| Database used for plans | `college_code_hub_test` (name contains `test`; synthetic data only) |
| Artifacts (local temp) | `query-plans-baseline.json`, `query-plans-final.json`, `query-plan-final.log`, `load-test-results.json`, `load-test-results-35s.json`, `queue-load-results.json` |

No production data was used. The tools refuse databases whose names do not contain `test`/`perf` for query-plan/queue load setup.

## 2. Index review and decision

Method: seed synthetic data, capture baseline plans, inspect sequential scans and sort nodes, apply only index changes justified by measured plans through a Prisma migration, re-run the same query set, and re-measure endpoint behavior.

### Added index (one)

Migration [`prisma/migrations/20261225120000_phase7_submission_timeline_index`](../prisma/migrations/20261225120000_phase7_submission_timeline_index/migration.sql):

```sql
CREATE INDEX "Submission_submittedAt_id_idx" ON "Submission"("submittedAt", "id");
```

Justification: the teacher lab-scoped submission list queries `Submission` filtered by submission lab OR assignment lab and orders by `("submittedAt" DESC, "id" DESC)` with a page limit. Without the timeline index PostgreSQL scanned the entire `Submission` table and sorted matching rows; with the index it walks newest-first and stops at the limit.

| Plan | Before | After |
| --- | --- | --- |
| `teacher.submissions.scoped_page` (120k submissions) | Seq Scan on `Submission` + Sort; `14.511 ms` execution (`16,496` scanned rows; `planning 0.336 ms`); initial capture recorded in the migration comment: `55.28 ms` | `Limit` over index scan on `Submission_submittedAt_id_idx`; `0.329 ms` execution (`planning 5.678 ms`); migration comment capture: `0.62 ms` |
| Indexes used after | none | `Submission_submittedAt_id_idx`, `AssignmentQuestion_pkey`, `Assignment_pkey`; no sequential scans on that query |

### Intentionally not indexed

The review script flags `unexpectedLargeSeqScans` on large tables; the final run reported **none**. Remaining large sequential scans are documented aggregate scans where an index would not remove the need to read the rows:

| Query | Final execution | Why no index added |
| --- | --- | --- |
| `teacher.submissions.scoped_count` | `48.954 ms` (full `Submission` scan, 120k rows) | Counting all lab-scoped submissions requires visiting all matching rows; a new index would not make the count sublinear without changing semantics/adding maintained counters. |
| `leaderboard.rebuild.submissions` | `28.649 ms` (Seq Scan 100,008 rows, 24.961 ms) | Periodic/full-scope snapshot rebuild reads all period submissions as an aggregate; scope/period aggregate caching already avoids request-path repeats. |
| `leaderboard.rebuild.grades` | `32.923 ms` (Seq Scan 100,000 `AssignmentGrade` rows) | Full-scope grade aggregate for leaderboard rebuild; not a point lookup. |
| `admin.analytics.trend` / `lab_submissions` / `department_submissions` / `submissions` / `grade_stats` | `47.092–86.620 ms` on 120k submissions | Dashboard aggregates scan/filter large row sets over time windows or groups; measured endpoint latency stayed acceptable locally after moving aggregation into PostgreSQL. |

No speculative indexes were added. If data grows by an order of magnitude, revisit with production `EXPLAIN` plans, retention/archival policies, partitioning, or maintained aggregates rather than guessing indexes.

Other reviewed plan results (final): `student.dashboard.recent_submissions` `0.033 ms` (index `Submission_studentId_submittedAt_idx`); `student.dashboard.activity_14d` `0.077 ms`; `student.dashboard.progress` `0.12 ms`; `teacher.submissions.by_assignment_question` `2.941 ms`; `teacher.analytics.lab_submissions` `4.921 ms`. The final query-plan run completed in 20,299 ms; all 37 queries completed with no unexpected large sequential scans.

## 3. Application-side optimizations

Measured drivers and changes:

- **Admin analytics aggregation moved into PostgreSQL.** Large `Submission`/grade statistics are computed with parameterized SQL aggregates (`$queryRaw`) instead of streaming ~100k rows into Node. Submission summary, activity windows, 30-day trend, per-lab, and per-department aggregates use SQL; completion and lab/department grade stats use flat `AssignmentGrade`/`QuestionGrade` SQL. Before/after snapshots of `submissions`, `activity`, `submissionTrends`, `labPerformance`, and `departmentPerformance` were identical.
- **Leaderboard rebuilds load flat tables.** Full-scope `Submission` and `AssignmentGrade` rows are read with raw SQL and joined against small lookup tables in memory instead of Prisma nested relation loading.
- **Rebuild coalescing.** Concurrent stale rebuild requests for the same leaderboard scope share a single in-flight rebuild, and all periods for that scope are rebuilt in one pass. A full `COLLEGE` all-period rebuild measured ~2.5 s.
- **Timezone formatting cache.** `localDateKey` in `src/lib/leaderboard.ts` reuses a cached `en-CA` `Intl.DateTimeFormat` instead of calling `formatToParts` per row (roughly 3× faster in isolation).
- **Warm analytics:** `getAdminAnalytics` measured ~247–298 ms warm and ~2.8–4.5 s cold on the synthetic dataset; the load test endpoint reached ~410 ms p50 once Redis/database caches were warm (down from a ~14.77 s pre-optimization endpoint observation on the same synthetic workload).

## 4. Dashboard/API load test

Script: `npm run perf:load` (`scripts/load-test.ts`). Configuration: production build server on `http://localhost:3000`, test DB with the synthetic dataset, WSL Redis 8, concurrency 8, mixed authenticated traffic across student/teacher/admin dashboard, submissions, analytics, leaderboards, notifications, problems, and audit-log endpoints. Zero-error threshold default `LOAD_MAX_ERROR_RATE=0.01`; both runs had 0 errors.

### 15-second run (`load-test-results.json`, generated 2026-12-25T07:37:10Z)

| Metric | Value |
| --- | --- |
| Requests / successes / errors | 784 / 784 / 0 |
| Throughput | 51.49 req/s |
| Latency p50 / p95 / p99 / max | 129.22 ms / 417.03 ms / 465.61 ms / 508.44 ms |
| Mean latency | 154.17 ms |

| Endpoint sample | Requests | p50 | p95 | p99 | Max | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| student `/api/v1/student/dashboard` | 124 | 141.74 ms | 206.05 ms | 239.96 ms | 275.55 ms | 0 |
| teacher `/api/v1/teacher/submissions?page=1` | 90 | 147.49 ms | 210.60 ms | 226.40 ms | 226.40 ms | 0 |
| teacher `/api/v1/teacher/analytics` | 90 | 207.54 ms | 304.00 ms | 352.44 ms | 352.44 ms | 0 |
| admin `/api/v1/admin/analytics` | 90 | 410.51 ms | 490.28 ms | 508.44 ms | 508.44 ms | 0 |
| student `/api/v1/student/submissions?page=1` | 60 | 93.36 ms | 163.90 ms | 198.56 ms | 198.56 ms | 0 |
| student `/api/v1/student/leaderboard` | 60 | 113.33 ms | 156.58 ms | 175.85 ms | 175.85 ms | 0 |
| teacher `/api/v1/teacher/leaderboard` | 60 | 28.37 ms | 64.53 ms | 75.67 ms | 75.67 ms | 0 |
| admin `/api/v1/admin/leaderboards` | 60 | 104.95 ms | 170.96 ms | 209.07 ms | 209.07 ms | 0 |
| student `/api/v1/notifications/unread-count` | 30 | 66.84 ms | 127.05 ms | 142.08 ms | 142.08 ms | 0 |
| student `/api/v1/student/problems?page=1` | 30 | 103.27 ms | 150.96 ms | 152.21 ms | 152.21 ms | 0 |
| teacher `/api/v1/notifications/unread-count` | 30 | 15.58 ms | 40.31 ms | 50.27 ms | 50.27 ms | 0 |
| admin `/api/v1/admin/audit-logs?page=1` | 30 | 101.47 ms | 162.33 ms | 175.60 ms | 175.60 ms | 0 |
| admin `/api/v1/notifications/unread-count` | 30 | 89.02 ms | 153.53 ms | 168.95 ms | 168.95 ms | 0 |

### 35-second run (`load-test-results-35s.json`, generated 2026-12-25T07:37:55Z)

| Metric | Value |
| --- | --- |
| Requests / successes / errors | 1,630 / 1,630 / 0 |
| Throughput | 46.48 req/s |
| Latency p50 / p95 / p99 / max | 130.70 ms / 415.90 ms / 531.34 ms / 4,490.97 ms |
| Mean latency | 172.00 ms |

The p95 remained consistent with the shorter run (~416 ms); the single max/p99 outlier (4.49 s on admin analytics, with a smaller leaderboard tail) is recorded honestly as tail latency under sustained mixed load. Admin analytics p50/p95 were 407.03/498.69 ms; teacher analytics p50/p95 were 194.72/285.49 ms.

## 5. Submission queue load test

Script: `npm run perf:queue` (`scripts/queue-load-test.ts`). Configuration: dedicated `college_code_hub_queue_test` database, WSL Redis 8 DB 14, real web worker code (`src/worker/index.ts`) with concurrency 8, and the local mock Judge0 server (`scripts/mock-judge0.ts`) responding over HTTP with an auth token. This validates queue enqueue/claim/retry plumbing, concurrency, DB finalization, and worker health; **it is not a Judge0 execution benchmark**.

Results (`queue-load-results.json`, generated 2026-12-25T07:38:38Z):

| Metric | Value |
| --- | --- |
| Jobs | 100 submitted |
| Worker concurrency | 8 |
| Enqueue time | 84.99 ms |
| Wall time | 6,509 ms |
| Throughput | 15.36 jobs/s |
| Per-job latency p50 / p95 / p99 / max | 3,595 ms / 5,980 ms / 6,425 ms / 6,427 ms |
| Final submission statuses | `{"ACCEPTED": 100}`; 100/100 accepted with all tests |
| Queue counts | completed 100, failed 0, waiting 0, active 0, delayed 0 |
| Worker health at end | `ok` |

## 6. Limitations

- Measurements are from a single Windows/WSL2 developer machine with an embedded PostgreSQL instance and Redis in WSL, not the target native Linux Docker host, not containerized resource limits, and not production hardware. Do not use these numbers as capacity SLAs. Docker Desktop/WSL2 runtime verification on 2026-12-26 covered stack startup/health/TLS smoke and backup/restore, not load benchmarking.
- Real Judge0 CE compile/execute throughput and sandbox limits were not measured; Judge0 Isolate execution is blocked on WSL2 (`13 Internal Error`, missing `/box/<source>`, cgroup v1 unavailable) and requires a native Linux host (see [`docker-verification.md`](docker-verification.md)).
- Admin analytics still has multi-second cold paths on 120k submissions and full-scan aggregate queries; at much larger volumes consider time-window pre-aggregation, archival, or partitioning guided by production query plans.
- No load test was run through Caddy/TLS; HTTPS overhead is expected to be small relative to app/DB latency but remains unmeasured until native Linux deployment.
