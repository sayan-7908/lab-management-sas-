# College Code Hub — Database Design

> Status: **Phases 1–6 implemented** in `prisma/schema.prisma` through the six committed migrations (`20261219084629_init_phase1`, `20261219102838_phase2_lab_management`, `20261219110432_phase3_assignments_and_problems`, `20261220120000_phase4_submissions_and_progress`, `20261222120000_phase5_grading_and_evaluation`, and `20261223120000_phase6_leaderboards_notifications`). The live schema covers the Phase 1 models (`User`, `Student`, `Teacher`, `Department`, `AcademicSession`, `Semester`, `Batch`, `Course`, `Lab`, `TeacherLabAssignment`, `AuditLog`, `SystemSetting`), the Phase 2 models (`LabBatch`, `LabEnrollment`, `LabSchedule`, `Announcement`), the Phase 3 models (`Assignment`, `AssignmentBatch`, `AssignmentQuestion`, `Problem`, `ProblemTemplate`, `TestCase`), the Phase 4 models (`Submission`, `SubmissionResult`, `StudentProgress`), the Phase 5 models (`AssignmentGrade`, `QuestionGrade`, `MarksAdjustment`), and the Phase 6 models (`Leaderboard`, `Notification`) with their enums (`Difficulty`, `Language`, `ProblemStatus`, `ProblemVisibility`, `AssignmentStatus`, `SubmissionStatus`, `GradeStatus`, `LeaderboardScope`, `LeaderboardPeriod`, `NotificationType`). All approved core models are now live; Phase 7 remains hardening/performance/deployment work.

## 1. Conventions

- PostgreSQL with Prisma ORM.
- Primary keys are UUIDs (`@default(uuid())`) to avoid sequential ID enumeration.
- Human-readable identifiers are separate unique fields: `Student.studentId`, `Teacher.teacherId`, `Lab.code`, `Problem.slug`, etc.
- All timestamps are stored in UTC. Display uses the configured college timezone.
- All tables include `createdAt` and `updatedAt` unless explicitly marked as append-only.
- Monetary values are not needed. Marks are integer points to avoid floating-point rounding.
- Sensitive records are archived/deactivated instead of hard-deleted. Graded academic history must remain auditable.
- Raw SQL is limited to reviewed migrations and parameterized analytics queries.
- `citext` or a lower-email unique index will make email comparisons case-insensitive.

## 2. Enums

```text
Role                    SUPER_ADMIN | TEACHER | STUDENT
UserStatus              ACTIVE | INACTIVE | SUSPENDED
LabStatus               DRAFT | ACTIVE | ARCHIVED
Difficulty              EASY | MEDIUM | HARD
Language                PYTHON | C | CPP | JAVA | JAVASCRIPT
ProblemStatus           DRAFT | PUBLISHED | ARCHIVED
ProblemVisibility       PUBLIC | LAB | ASSIGNMENT
AssignmentStatus        DRAFT | PUBLISHED | ARCHIVED
SubmissionStatus        PENDING | RUNNING | ACCEPTED | WRONG_ANSWER |
                        TIME_LIMIT_EXCEEDED | MEMORY_LIMIT_EXCEEDED |
                        COMPILATION_ERROR | RUNTIME_ERROR | SYSTEM_ERROR
EnrollmentStatus        ACTIVE | DROPPED | COMPLETED
EnrollmentSource        BATCH | MANUAL
GradeStatus             PENDING | AUTO_GRADED | NEEDS_REVIEW | REVIEWED
LeaderboardScope        COLLEGE | DEPARTMENT | LAB
LeaderboardPeriod       ALL_TIME | WEEKLY | MONTHLY
AnnouncementAudience    ALL | ROLE | DEPARTMENT | LAB
NotificationType        DEADLINE | ANNOUNCEMENT | GRADE | SUBMISSION | SYSTEM
```

`AuditLog.action` is a controlled string (for example `STUDENT_CREATED`, `LAB_TEACHER_CHANGED`, `MARKS_ADJUSTED`) so new audited actions do not require an enum migration.

## 3. ER Diagram

```mermaid
erDiagram
    USER ||--o| STUDENT : has
    USER ||--o| TEACHER : has
    USER ||--o{ TEACHER_LAB_ASSIGNMENT : assigns
    USER ||--o{ PROBLEM : creates
    USER ||--o{ ASSIGNMENT : creates
    USER ||--o{ ASSIGNMENT_GRADE : grades
    USER ||--o{ MARKS_ADJUSTMENT : adjusts
    USER ||--o{ ANNOUNCEMENT : creates
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ AUDIT_LOG : acts
    USER ||--o{ SYSTEM_SETTING : updates

    DEPARTMENT ||--o{ STUDENT : contains
    DEPARTMENT ||--o{ TEACHER : contains
    DEPARTMENT ||--o{ BATCH : contains
    DEPARTMENT ||--o{ COURSE : offers
    DEPARTMENT ||--o{ ANNOUNCEMENT : targets

    SEMESTER ||--o{ STUDENT : current
    SEMESTER ||--o{ COURSE : contains

    ACADEMIC_SESSION ||--o{ BATCH : entry
    ACADEMIC_SESSION ||--o{ LAB_BATCH : scopes
    ACADEMIC_SESSION ||--o{ LAB_ENROLLMENT : scopes
    ACADEMIC_SESSION ||--o{ LAB_SCHEDULE : scopes

    BATCH ||--o{ STUDENT : groups
    BATCH ||--o{ LAB_BATCH : assigned
    BATCH ||--o{ LAB_ENROLLMENT : enrolled
    BATCH ||--o{ ASSIGNMENT_BATCH : targeted
    BATCH ||--o{ LAB_SCHEDULE : scheduled

    COURSE ||--o{ ASSIGNMENT : contextualizes
    COURSE ||--o{ LAB_SCHEDULE : scheduled

    LAB ||--o{ TEACHER_LAB_ASSIGNMENT : staffed_by
    LAB ||--o{ LAB_BATCH : hosts
    LAB ||--o{ LAB_ENROLLMENT : contains
    LAB ||--o{ LAB_SCHEDULE : schedules
    LAB ||--o{ ASSIGNMENT : owns
    LAB ||--o{ PROBLEM : scopes
    LAB ||--o{ ANNOUNCEMENT : targets

    TEACHER ||--o{ TEACHER_LAB_ASSIGNMENT : assigned
    TEACHER_LAB_ASSIGNMENT }o--|| LAB : to_lab
    TEACHER_LAB_ASSIGNMENT }o--|| TEACHER : to_teacher
    TEACHER_LAB_ASSIGNMENT }o--|| USER : assigned_by

    LAB_BATCH }o--|| LAB : in
    LAB_BATCH }o--|| BATCH : for
    LAB_BATCH }o--|| ACADEMIC_SESSION : during

    LAB_ENROLLMENT }o--|| LAB : in
    LAB_ENROLLMENT }o--|| STUDENT : for
    LAB_ENROLLMENT }o--|| BATCH : from
    LAB_ENROLLMENT }o--|| ACADEMIC_SESSION : during

    LAB_SCHEDULE }o--|| LAB : in
    LAB_SCHEDULE }o--o| BATCH : for
    LAB_SCHEDULE }o--o| COURSE : for
    LAB_SCHEDULE }o--|| ACADEMIC_SESSION : during

    ASSIGNMENT ||--o{ ASSIGNMENT_BATCH : targets
    ASSIGNMENT ||--o{ ASSIGNMENT_QUESTION : contains
    ASSIGNMENT ||--o{ ASSIGNMENT_GRADE : has
    ASSIGNMENT_BATCH }o--|| BATCH : for
    ASSIGNMENT_BATCH }o--|| ASSIGNMENT : in
    ASSIGNMENT }o--|| LAB : owned_by
    ASSIGNMENT }o--o| COURSE : for
    ASSIGNMENT }o--|| USER : created_by

    ASSIGNMENT_QUESTION }o--|| ASSIGNMENT : in
    ASSIGNMENT_QUESTION }o--|| PROBLEM : asks
    ASSIGNMENT_QUESTION ||--o{ SUBMISSION : attempted
    ASSIGNMENT_QUESTION ||--o{ QUESTION_GRADE : graded

    PROBLEM ||--o{ PROBLEM_TEMPLATE : has
    PROBLEM ||--o{ TEST_CASE : has
    PROBLEM ||--o{ SUBMISSION : receives
    PROBLEM ||--o{ STUDENT_PROGRESS : tracks
    PROBLEM }o--o| LAB : scoped_to
    PROBLEM }o--|| USER : created_by

    TEST_CASE ||--o{ SUBMISSION_RESULT : evaluates
    SUBMISSION ||--o{ SUBMISSION_RESULT : contains
    SUBMISSION }o--|| STUDENT : by
    SUBMISSION }o--|| PROBLEM : for
    SUBMISSION }o--o| ASSIGNMENT_QUESTION : context
    SUBMISSION }o--o| LAB : snapshot_lab

    STUDENT ||--o{ STUDENT_PROGRESS : progresses
    STUDENT ||--o{ ASSIGNMENT_GRADE : receives
    STUDENT ||--o{ SUBMISSION : makes
    STUDENT ||--o{ LEADERBOARD : ranked

    ASSIGNMENT_GRADE ||--o{ QUESTION_GRADE : contains
    ASSIGNMENT_GRADE ||--o{ MARKS_ADJUSTMENT : adjusted
    QUESTION_GRADE ||--o{ MARKS_ADJUSTMENT : adjusted
    QUESTION_GRADE }o--o| SUBMISSION : accepted_from

    ANNOUNCEMENT ||--o{ NOTIFICATION : produces
    ANNOUNCEMENT }o--o| DEPARTMENT : targets
    ANNOUNCEMENT }o--o| LAB : targets
```

## 4. Model Specifications

### Identity and academic structure

#### User

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| name | string | required |
| email | string | unique, lowercase |
| passwordHash | string | required, never serialized |
| role | Role | required |
| status | UserStatus | default ACTIVE |
| phone | string? | optional |
| avatarUrl | string? | optional |
| lastLoginAt | datetime? | optional |
| failedLoginAttempts | int | default 0 |
| lockedUntil | datetime? | optional |
| sessionVersion | int | default 0 |
| mustChangePassword | boolean | default true |
| deletedAt | datetime? | soft delete |

Indexes: `(role, status)`, `deletedAt`, unique lower-case email.

#### Student

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| userId | UUID | unique FK User |
| studentId | string | unique, human-readable |
| departmentId | UUID | FK Department |
| currentSemesterId | UUID | FK Semester |
| batchId | UUID? | FK Batch |
| rollNumber | string? | optional |
| admissionYear | int | required |

Indexes: `departmentId`, `batchId`, `currentSemesterId`, unique `(departmentId, rollNumber)` when roll number is present.

#### Teacher

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| userId | UUID | unique FK User |
| teacherId | string | unique, human-readable |
| departmentId | UUID | FK Department |
| designation | string? | optional |
| joiningDate | date? | optional |

Index: `departmentId`.

#### Department

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| code | string | unique |
| name | string | unique |
| shortName | string? | optional |
| isActive | boolean | default true |

#### AcademicSession

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| name | string | unique, e.g. `2026-2027` |
| startDate | date | required |
| endDate | date | required |
| isActive | boolean | default false |

Partial unique index: only one row may have `isActive = true`.

#### Semester

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| number | int | unique, 1–8 |
| label | string | required |

#### Batch

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| code | string | unique |
| name | string | required |
| departmentId | UUID | FK Department |
| admissionYear | int | required |
| entrySessionId | UUID? | FK AcademicSession |

Index: `(departmentId, admissionYear)`.

#### Course

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| code | string | unique |
| name | string | required |
| departmentId | UUID | FK Department |
| semesterId | UUID? | FK Semester |
| credits | int? | optional |
| isActive | boolean | default true |

### Labs and enrollment

#### Lab

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| code | string | unique |
| name | string | required |
| roomNumber | string | required |
| capacity | int | required |
| description | text? | optional |
| status | LabStatus | default DRAFT |

Index: `status`.

A lab in `ACTIVE` status must have exactly one active `TeacherLabAssignment`.

#### TeacherLabAssignment

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| labId | UUID | FK Lab |
| teacherId | UUID | FK Teacher |
| assignedById | UUID | FK User (super admin) |
| assignedAt | datetime | default now |
| unassignedAt | datetime? | optional |
| reason | text? | optional |

Partial unique index retained from the Phase 1 SQL migration:

```sql
CREATE UNIQUE INDEX "TeacherLabAssignment_active_lab_key"
  ON "TeacherLabAssignment" ("labId")
  WHERE "unassignedAt" IS NULL;
```

Migration `20261227000000_allow_multiple_labs_per_teacher` drops the former `TeacherLabAssignment_active_teacher_key` partial unique index so one teacher can be responsible for multiple active labs. A check constraint `TeacherLabAssignment_timeline_check` still requires `unassignedAt IS NULL OR unassignedAt >= assignedAt`. The lab services still enforce that an active lab has exactly one responsible teacher (activation is rejected without one; reassignment closes the old assignment and creates the new one in one serializable transaction), and the remaining partial unique index prevents a second active teacher on a lab.

Indexes: `labId`, `teacherId`, `unassignedAt`.

This gives the required cardinality:

- one active teacher per lab;
- a teacher may hold multiple active lab assignments;
- complete assignment history retained.

When a teacher has multiple active labs, the selected lab comes from the `cch_teacher_lab` cookie, which is validated against active `TeacherLabAssignment` rows on every request; stale or invalid selections fall back deterministically (ordered by `assignedAt desc`, `lab.code asc`, `id asc`). The cookie is only a selection hint and never grants authorization; cross-lab resource IDs continue to return 404.

#### LabBatch

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| labId | UUID | FK Lab |
| batchId | UUID | FK Batch |
| academicSessionId | UUID | FK AcademicSession |
| assignedById | UUID | FK User |
| createdAt | datetime | default now |

Unique: `(labId, batchId, academicSessionId)`.

#### LabEnrollment

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| labId | UUID | FK Lab |
| studentId | UUID | FK Student |
| batchId | UUID | FK Batch, snapshot at enrollment |
| academicSessionId | UUID | FK AcademicSession |
| status | EnrollmentStatus | default ACTIVE |
| source | EnrollmentSource | default MANUAL |
| enrolledAt | datetime | default now |
| droppedAt | datetime? | optional |

Unique: `(labId, studentId, academicSessionId)`.
Indexes: `(labId, status)`, `(studentId, status)`.

Adding a `LabBatch` may bulk-create enrollments for the batch. Individual enrollment is also supported.

#### LabSchedule

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| labId | UUID | FK Lab |
| batchId | UUID? | FK Batch |
| courseId | UUID? | FK Course |
| academicSessionId | UUID | FK AcademicSession |
| dayOfWeek | int | 1–7 |
| startTime | string | `HH:mm` |
| endTime | string | `HH:mm` |
| room | string? | optional |
| isActive | boolean | default true |

Index: `(labId, dayOfWeek)`.

### Assignments and problems

#### Assignment

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| labId | UUID | FK Lab |
| createdById | UUID | FK User |
| courseId | UUID? | FK Course |
| title | string | required |
| description | text | markdown |
| instructions | text? | optional |
| startAt | datetime | required |
| dueAt | datetime | required, after startAt |
| status | AssignmentStatus | default DRAFT |
| allowLateSubmission | boolean | default false |
| latePenaltyPercent | int | 0–100, default 0 |
| publishedAt | datetime? | optional |
| archivedAt | datetime? | optional |

Indexes: `(labId, status, dueAt)`, `createdById`.

#### AssignmentBatch

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| assignmentId | UUID | FK Assignment |
| batchId | UUID | FK Batch |

Unique: `(assignmentId, batchId)`.

No rows means the assignment targets the whole lab. Otherwise, only students whose lab enrollment batch is targeted can access it.

#### AssignmentQuestion

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| assignmentId | UUID | FK Assignment |
| problemId | UUID | FK Problem |
| order | int | required |
| points | int | required, > 0 |

Unique: `(assignmentId, problemId)`, `(assignmentId, order)`.

Published assignment questions and their test cases are locked against edits; super-admin override is audited.

#### Problem

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| slug | string | unique |
| title | string | required |
| description | text | sanitized markdown |
| inputFormat | text? | optional |
| outputFormat | text? | optional |
| constraints | text? | optional |
| difficulty | Difficulty | required |
| visibility | ProblemVisibility | required |
| status | ProblemStatus | default DRAFT |
| labId | UUID? | FK Lab; null for public/global problems |
| createdById | UUID | FK User |
| timeLimitMs | int | default 2000 |
| memoryLimitKb | int | default 262144 |

Indexes: `(labId, status)`, `difficulty`, `visibility`; trigram index on title.

#### ProblemTemplate

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| problemId | UUID | FK Problem |
| language | Language | required |
| starterCode | text | required |

Unique: `(problemId, language)`.

#### TestCase

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| problemId | UUID | FK Problem |
| input | text | required |
| expectedOutput | text | required |
| explanation | text? | optional |
| isHidden | boolean | default true |
| order | int | required |

Unique: `(problemId, order)`.
Index: `(problemId, isHidden, order)`.

Hidden test case content is never included in student-facing DTOs.

### Submissions, progress, and grading

#### Submission

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| studentId | UUID | FK Student |
| problemId | UUID | FK Problem |
| assignmentQuestionId | UUID? | FK AssignmentQuestion |
| labId | UUID? | FK Lab, snapshot for assignment submissions |
| language | Language | required |
| sourceCode | text | required, max enforced in API |
| customInput | text? | run-only |
| isRunOnly | boolean | default false |
| status | SubmissionStatus | default PENDING |
| judgeToken | string? | internal only |
| compileOutput | text? | internal/teacher-visible |
| stdout | text? | run-only/custom run |
| stderr | text? | sanitized before student display |
| executionTimeMs | int? | optional |
| memoryKb | int? | optional |
| passedTests | int? | optional, >= 0 and <= totalTests |
| totalTests | int? | optional, >= 0 |
| submittedAt | datetime | default now |
| startedAt | datetime? | set when worker claims `PENDING → RUNNING`; >= submittedAt |
| completedAt | datetime? | >= coalesce(startedAt, submittedAt) |

Indexes: `(studentId, submittedAt)`, `(problemId, status)`, `(assignmentQuestionId)`, `(labId, submittedAt)`, `status`.

Run-only submissions are excluded from progress, grades, and leaderboards.

#### SubmissionResult

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| submissionId | UUID | FK Submission |
| testCaseId | UUID? | FK TestCase; null for custom runs |
| order | int | required |
| verdict | SubmissionStatus | required |
| isHiddenSnapshot | boolean | required |
| executionTimeMs | int? | optional |
| memoryKb | int? | optional |
| stdout | text? | internal; redacted for hidden tests |
| stderr | text? | internal; redacted for hidden tests |
| createdAt | datetime | default now |

Indexes: `submissionId`. Unique: `(submissionId, order)`.

For student responses, hidden result rows expose only order, verdict, time, and memory. Hidden input, expected output, stdout, and stderr are omitted; hidden `SubmissionResult` rows are stored with `stdout` and `stderr` null.

#### StudentProgress

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| studentId | UUID | FK Student |
| problemId | UUID | FK Problem |
| status | string | `ATTEMPTED` or `SOLVED` |
| attempts | int | default 0 |
| acceptedCount | int | default 0 |
| bestSubmissionId | UUID? | FK Submission |
| firstSolvedAt | datetime? | optional |
| lastAttemptedAt | datetime | required |

Unique: `(studentId, problemId)`.
Index: `(studentId, status)`.

#### AssignmentGrade

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| assignmentId | UUID | FK Assignment, Restrict |
| studentId | UUID | FK Student, Restrict |
| autoScore | int | default 0, non-negative |
| finalScore | int | default 0, non-negative |
| feedback | text? | teacher feedback |
| status | GradeStatus | default `PENDING` |
| isLate | boolean | default false |
| gradedById | UUID? | FK User, SetNull |
| finalizedAt | datetime? | optional |
| createdAt / updatedAt | datetime | timestamps |

Unique: `(assignmentId, studentId)`. Indexes: `(assignmentId, status)`, `(studentId, status)`, `gradedById`.

`autoScore` is derived from accepted submissions and the late policy; `finalScore` is the effective score after any audited manual adjustment. A SQL check requires `REVIEWED` rows to have both `finalizedAt` and `gradedById`.

#### QuestionGrade

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| assignmentGradeId | UUID | FK AssignmentGrade, Cascade |
| assignmentQuestionId | UUID | FK AssignmentQuestion, Restrict |
| autoScore | int | default 0, non-negative |
| finalScore | int | default 0, non-negative |
| feedback | text? | optional |
| acceptedSubmissionId | UUID? | FK Submission, SetNull |
| evaluatedAt | datetime | default now |

Unique: `(assignmentGradeId, assignmentQuestionId)`. Indexes: `assignmentQuestionId`, `acceptedSubmissionId`.

`acceptedSubmissionId` identifies the accepted non-run-only submission that earned automatic credit.

#### MarksAdjustment

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| assignmentGradeId | UUID? | FK AssignmentGrade, Restrict |
| questionGradeId | UUID? | FK QuestionGrade, Restrict |
| previousScore | int | required, non-negative |
| newScore | int | required, non-negative |
| reason | text | required, trimmed length >= 5 |
| adjustedById | UUID | FK User, Restrict |
| createdAt | datetime | default now |

Append-only manual mark history. A SQL check constraint requires exactly one of `assignmentGradeId` and `questionGradeId` to be non-null, and indexes cover `(assignmentGradeId, createdAt)`, `(questionGradeId, createdAt)`, and `(adjustedById, createdAt)`.

### Engagement, ranking, and system

#### Leaderboard

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| scope | LeaderboardScope | required |
| scopeId | string | `COLLEGE` for college scope, otherwise department UUID or lab UUID |
| period | LeaderboardPeriod | required |
| periodKey | string | `YYYY-Www` (ISO week in college timezone), `YYYY-MM` (college timezone), or `ALL` |
| studentId | UUID | FK Student |
| rank | int | required |
| points | int | required |
| codingPoints | int | required |
| assignmentPoints | int | required |
| consistencyPoints | int | required |
| easySolved | int | required |
| mediumSolved | int | required |
| hardSolved | int | required |
| acceptanceRate | float | required |
| computedAt | datetime | required |

Unique: `(scope, scopeId, period, periodKey, studentId)`.
Indexes: `(scope, scopeId, period, periodKey, rank)` and `(studentId)`.

This is a rebuildable snapshot. PostgreSQL remains the source of truth; snapshots include every non-deleted student in the resolved scope (including zero-point students) and are replaced atomically per `(scope, scopeId, period, periodKey)` during rebuilds. Rankings use the approved tie-breakers (points, hard solved, medium solved, acceptance rate, earliest last accepted submission, student ID). Redis caches views briefly and carries a dirty marker, but cache loss never changes academic data.

#### Announcement

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| title | string | required |
| body | text | sanitized markdown |
| audience | AnnouncementAudience | required |
| role | Role? | optional when audience = ROLE |
| departmentId | UUID? | FK Department |
| labId | UUID? | FK Lab |
| priority | string | `NORMAL`, `IMPORTANT`, `URGENT` |
| publishedAt | datetime | required |
| expiresAt | datetime? | optional |
| createdById | UUID | FK User |

Index: `(audience, publishedAt)`.

#### Notification

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| userId | UUID | FK User |
| type | NotificationType | required |
| title | string | required |
| body | text | required |
| link | string? | internal relative URL (`/...`, not protocol-relative `//...`) |
| announcementId | UUID? | FK Announcement, SetNull on delete |
| dedupeKey | string? | unique, non-empty when set, used for idempotent reminders and announcement fan-out |
| readAt | datetime? | optional; `null` means unread |
| createdAt | datetime | default now |

Indexes: `(userId, readAt, createdAt)`, `(userId, createdAt)`, and `(announcementId)`.

Notifications are always owned by one user; APIs never return another user's notifications and report foreign/malformed IDs as `404`. `userId` uses `Restrict` so user history is preserved.

#### AuditLog

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| actorId | UUID? | FK User |
| actorRole | Role? | snapshot |
| action | string | required |
| entityType | string | required |
| entityId | string? | optional |
| metadata | json? | before/after values |
| ipAddress | string? | optional |
| userAgent | string? | optional |
| requestId | string? | optional |
| createdAt | datetime | default now |

Append-only. Indexes: `(actorId, createdAt)`, `(entityType, entityId)`, `createdAt`.

#### SystemSetting

| Field | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| key | string | unique |
| value | json | required |
| description | string? | optional |
| updatedById | UUID? | FK User |

Examples: college profile, active academic session, college timezone (`college.timezone`, invalid/missing falls back to `Asia/Kolkata` for leaderboard windows), leaderboard weights (`leaderboard.weights`, merged with defaults and clamped by `normalizeLeaderboardWeights`), late-penalty defaults, Judge0 language mapping metadata.

## 5. Critical Constraints and Indexes

Implemented in the Phase 1 migration (`20261219084629_init_phase1`):

- `TeacherLabAssignment_active_lab_key` partial unique index enforces one active teacher per lab while preserving assignment history. Migration `20261227000000_allow_multiple_labs_per_teacher` drops `TeacherLabAssignment_active_teacher_key` so a teacher may hold multiple active lab assignments.
- `TeacherLabAssignment_timeline_check` rejects assignments whose end precedes their start.
- `AcademicSession_single_active_key` allows at most one active academic session, and `AcademicSession_date_range_check` requires `endDate > startDate`.
- `User_email_lower_key` uniquely indexes `lower(email)` for case-insensitive email uniqueness alongside the normalized lowercase email column.
- `Semester_number_range_check` restricts semesters to 1–8, and `Lab_capacity_positive_check` requires lab capacity to be positive.

Implemented in the Phase 2 migration (`20261219102838_phase2_lab_management`):

- `LabBatch_labId_batchId_academicSessionId_key` prevents duplicate batch assignment per lab and session.
- `LabEnrollment_labId_studentId_academicSessionId_key` prevents duplicate enrollment per lab, student, and session.
- `LabEnrollment_dropped_at_check` requires `droppedAt` to be null for `ACTIVE` enrollments and non-null for `DROPPED`/`COMPLETED` enrollments.
- `LabSchedule_day_of_week_check` restricts schedules to days 1–7, and `LabSchedule_time_format_check` enforces `HH:mm` format with `startTime < endTime`.
- `Announcement_audience_target_check` enforces audience-specific targeting (role, department, or lab), `Announcement_priority_check` restricts priorities, and `Announcement_expiry_check` requires expiry after publish time.
- Service-level rules enforce a responsible teacher before lab activation and reject overlapping active schedules per lab, session, and day.

Implemented in the Phase 3 migration (`20261219110432_phase3_assignments_and_problems`):

- `Assignment_timeline_check` requires `dueAt > startAt`, and `Assignment_late_penalty_check` restricts `latePenaltyPercent` to 0–100.
- `AssignmentQuestion_points_check` requires positive points, and `AssignmentQuestion_order_check` requires order ≥ 1.
- `Problem_limits_check` requires positive time and memory limits, and `Problem_visibility_lab_check` requires `PUBLIC` problems to have no lab while `LAB`/`ASSIGNMENT` problems must reference a lab.
- `TestCase_order_check` requires order ≥ 1.
- Unique indexes prevent duplicate batch targets per assignment, duplicate problems per assignment, duplicate question order within an assignment, duplicate templates per problem/language, and duplicate test-case order within a problem.
- `AssignmentBatch` controls targeted batches; no rows means the whole lab.
- Service-level rules enforce publish readiness (at least one question, a future deadline, starter template, visible and hidden tests, and valid limits), teacher immutability for locked content, audited super-admin override reasons, and lab ownership for every teacher-managed resource.
- Hidden tests are filtered server-side at query time before any student-facing serialization (implemented for student assignment/workspace APIs in Phases 3–4 and for hidden submission results in Phase 4).

Implemented in the Phase 4 migration (`20261220120000_phase4_submissions_and_progress`):

- `Submission_source_code_check` requires non-empty source code.
- `Submission_custom_input_run_only_check` allows `customInput` only when `isRunOnly = true`.
- `Submission_metrics_check` requires non-negative execution time, memory, passed/total tests, and `passedTests <= totalTests`.
- `Submission_timeline_check` enforces `startedAt >= submittedAt` and `completedAt >= coalesce(startedAt, submittedAt)`.
- `SubmissionResult_order_check` requires order ≥ 1, `SubmissionResult_metrics_check` requires non-negative metrics, and `SubmissionResult_submissionId_order_key` makes result order unique per submission.
- `StudentProgress_studentId_problemId_key` is unique per student/problem; `StudentProgress_status_check` restricts status to `ATTEMPTED` or `SOLVED`; `StudentProgress_attempts_check` requires `0 <= acceptedCount <= attempts`; `StudentProgress_solved_check` requires `SOLVED` rows to have `acceptedCount > 0` and `firstSolvedAt` set.
- `SubmissionResult` rows cascade-delete with their submission; submissions and progress reference students/problems with `Restrict` to preserve academic history. `bestSubmissionId` is `SetNull` on submission deletion.
- Service/worker rules exclude run-only executions from progress, update `StudentProgress` only for graded submissions, preserve `SOLVED` after a later failure, and never store stdout/stderr for hidden test results.

Implemented in the Phase 5 migration (`20261222120000_phase5_grading_and_evaluation`):

- `AssignmentGrade_assignmentId_studentId_key` makes one grade row per assignment/student, and `QuestionGrade_assignmentGradeId_assignmentQuestionId_key` makes one question grade per grade/assignment question.
- `AssignmentGrade_scores_nonnegative_check`, `QuestionGrade_scores_nonnegative_check`, and `MarksAdjustment_scores_nonnegative_check` require non-negative automatic, final, previous, and new scores.
- `AssignmentGrade_finalized_check` requires `REVIEWED` grades to have both `finalizedAt` and `gradedById` set.
- `MarksAdjustment_target_check` requires exactly one of `assignmentGradeId` and `questionGradeId`, and `MarksAdjustment_reason_check` requires a trimmed reason of at least five characters.
- `AssignmentGrade` and `QuestionGrade` cascade only from `AssignmentGrade` to `QuestionGrade` and use `Restrict` against assignments/students/users to preserve academic history; `gradedById` and `acceptedSubmissionId` are `SetNull` on referenced-user/submission removal. `MarksAdjustment` is append-only and references grades/users with `Restrict`.
- Service/worker rules calculate question credit from accepted non-run-only assignment submissions, apply late penalties, serialize recalculation with advisory locks, lock `REVIEWED` grades against teacher changes, and require audited super-admin overrides.

Implemented in the Phase 6 migration (`20261223120000_phase6_leaderboards_notifications`):

- `Leaderboard_scope_scopeId_period_periodKey_studentId_key` makes one snapshot row per scope/period/student, and `Leaderboard_scope_scopeId_period_periodKey_rank_idx` plus `Leaderboard_studentId_idx` support ranked reads and student history/recalculation.
- `Leaderboard_values_check` requires `rank >= 1`, non-negative points/difficulty counts, and `acceptanceRate` between 0 and 100; `Leaderboard_scopeId_periodKey_check` requires non-empty trimmed scope and period keys.
- `Notification_dedupeKey_key` makes dedupe keys globally unique; `Notification_link_check` allows only null or internal absolute-path links (`/...` but not `//...`); `Notification_dedupeKey_nonempty_check` rejects blank dedupe keys. `Notification` indexes cover `(userId, readAt, createdAt)`, `(userId, createdAt)`, and `(announcementId)`.
- Foreign keys: `Leaderboard.studentId` and `Notification.userId` use `Restrict`; `Notification.announcementId` uses `SetNull`.
- Service/worker rules: leaderboard snapshots are rebuildable and atomically replaced per scope/period; weekly/monthly windows use ISO-week and calendar-month boundaries in the configured college timezone; run-only submissions are excluded; notification fan-out and 24h/1h deadline reminders rely on unique dedupe keys and skipDuplicates; report generation never selects hidden tests.

Implemented in the Phase 7 migration (`20261225120000_phase7_submission_timeline_index`):

- `Submission_submittedAt_id_idx` on `Submission(submittedAt, id)` is the only index added in Phase 7. It was justified by measured `EXPLAIN (ANALYZE, BUFFERS)` plans on a synthetic 2,500-student / 200-problem / 120,000-submission dataset: the teacher lab-scoped submission page query (ordered by `submittedAt DESC, id DESC` across the submission-lab/assignment-lab OR filter) changed from a sequential scan + sort (`14.511 ms` in the baseline review; `55.28 ms` in the initial capture noted in the migration) to an index-backed limit (`0.329 ms` in the final review; `0.62 ms` initial capture). Full-scan counts and leaderboard rebuild aggregates were intentionally left unindexed. See [`performance.md`](performance.md) for the full plan review.
- Phase 7 otherwise adds no domain models or seed data; hardening, security, accessibility, performance, and deployment concerns are documented in [`security.md`](security.md), [`accessibility.md`](accessibility.md), [`performance.md`](performance.md), and [`production-operations.md`](production-operations.md).

Implemented in the multi-lab teacher migration (`20261227000000_allow_multiple_labs_per_teacher`):

- Drops only `TeacherLabAssignment_active_teacher_key`; keeps `TeacherLabAssignment_active_lab_key`, `TeacherLabAssignment_timeline_check`, and complete assignment history.
- A teacher can be assigned to multiple active labs; teacher-scoped services select one active assignment using the validated `cch_teacher_lab` cookie with deterministic server-side fallback, and cross-lab resources remain 404.

Cross-cutting design rules (implemented through Phase 7):

- All foreign keys use `Restrict` by default where historical academic data must survive. Cascades are limited to genuinely owned transient data such as submission results and question grades inside an assignment grade.
- Soft deletion applies to users, labs, and content where audit/history must remain intact.
- No speculative indexes are added; index changes require measured query plans and a committed Prisma migration.

## 6. Data Lifecycle

- **Deactivating a student/teacher:** set `User.status = INACTIVE`; increment `sessionVersion`; retain enrollments, submissions, and grades.
- **Changing a lab teacher:** close the existing assignment and create the new one in one transaction; audit both records. The teacher's other active lab assignments are unaffected.
- **Archiving a lab:** set status `ARCHIVED`; prevent new assignments/enrollments; preserve history.
- **Deleting a problem/question:** allowed only while unused and in draft; otherwise archive. Published assignment content is immutable except for audited super-admin override.
- **Dropping an enrollment:** set status `DROPPED`; block new assignment submissions; retain historical submissions/grades.
- **Grade adjustments:** never overwrite audit history. Each assignment or question mark change is validated against the assignment/question maximum, writes an append-only `MarksAdjustment` row and an `AuditLog` row with previous/updated marks, reason, override reason if any, actor, and timestamp, and moves non-finalized grades to `NEEDS_REVIEW`.
- **Automatic grading and recalculation:** accepted non-run-only submissions linked to an assignment question earn credit when the judge worker completes them; an accepted submission submitted after `dueAt` earns `floor(points * (100 - latePenaltyPercent) / 100)` only when `allowLateSubmission` is true, otherwise zero. `AssignmentGrade.autoScore` is the sum of question `autoScore`; question `finalScore` keeps the latest question adjustment or falls back to `autoScore`, and assignment `finalScore` keeps the latest assignment adjustment or falls back to the sum of question `finalScore`s. Recalculation runs inside the verdict transaction and after deadline/late-policy/question changes, preserves `NEEDS_REVIEW`, and skips `REVIEWED` grades unless an audited super-admin override explicitly recalculates them.
- **Finalization and override:** finalization sets `REVIEWED`, `gradedById`, and `finalizedAt`. Teacher mutations on a finalized grade return `409 GRADE_FINALIZED`; only Super Admin overrides with an `overrideReason` (minimum 5 trimmed characters) may adjust marks/feedback, change finalization, or recalculate finalized grades, and each writes a `GRADE_OVERRIDE_*` audit entry. Removing an assignment question with submissions or `QuestionGrade` rows returns `409 QUESTION_HAS_GRADES`.
- **Student evaluation visibility:** student grade APIs/pages return only the authenticated student's own grade for a published assignment targeted to their active lab enrollment. Marks, per-question scores, and feedback remain hidden until `REVIEWED`; even after finalization, adjustment reasons and actor IDs are never exposed, and history entries contain only score/previous score/timestamp and automatic vs manual type.
- **Run/submit execution:** the web service creates `PENDING` submissions and enqueues only the submission ID; the worker claims `PENDING → RUNNING` with `startedAt`, stores results/verdict and `completedAt`, updates `StudentProgress` only for graded submissions (Run-only rows are excluded), and recalculates assignment grades for graded assignment-linked submissions. Hidden result rows store no stdout/stderr; stale `RUNNING` rows are marked `SYSTEM_ERROR`.
- **Leaderboard snapshots and caching:** snapshots are rebuilt on demand when missing/stale, after admin weight updates or manual rebuilds, and periodically by the worker (`LEADERBOARD_REBUILD_INTERVAL_MS`). Relevant mutations (submissions/verdicts, grading, people/labs/assignments) mark leaderboard cache state dirty and invalidate cached views best-effort; stale/missing snapshots are recalculated from PostgreSQL source rows. Admin weight updates validate partial/full weight payloads, persist merged weights in `SystemSetting` key `leaderboard.weights`, clear cache/dirty state as needed, and audit `LEADERBOARD_WEIGHTS_UPDATED`; manual rebuilds audit `LEADERBOARDS_REBUILT`.
- **Notifications:** per-user notifications are inserted idempotently through unique `dedupeKey` values (`skipDuplicates`). Announcement creation/update fans out notifications inside the same transaction to active targeted users (dedupe key per announcement+user), and the worker's scheduled job fans out due announcements and creates 24-hour and 1-hour deadline reminders for active enrolled targeted students who have not completed every assignment question (dedupe key per kind+assignment+user). Reading a notification sets `readAt`; read-all sets `readAt` for all unread rows of that user and returns the updated count/unread count. Run-only submissions never affect completion/reminders.
- **Search and report exports:** search reads are role-scoped in the service layer (super admin global; teacher active lab students/assignments/problems; student targeted published assignments/problems/enrolled labs; live announcements) and never select hidden tests or out-of-scope rows. Reports read existing aggregate/leaderboard services and never include hidden test content; CSV output uses UTF-8 BOM and formula-injection neutralization, and PDF output uses the dependency-free Helvetica generator. Every report download writes an audit log entry.
- **Backups and restore:** daily PostgreSQL backups are created by `scripts/backup-postgres.sh` as compressed custom-format `pg_dump` archives (`--no-owner --no-privileges`) validated with `pg_restore --list`, accompanied by SHA-256 checksums, with restrictive file permissions and a default 14-day retention window that always keeps the newest archive. `scripts/restore-postgres.sh` verifies the checksum and archive, restores into a fresh target database (or `--clean` after writers are stopped and a safety backup is taken), and prints verification row counts. A local PostgreSQL 18 restore drill on 2026-12-25 matched source counts (`migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`), preserved `Submission_submittedAt_id_idx`, passed a `--clean` restore, and reported Prisma schema up to date. Procedures and retention policy are in [`production-operations.md`](production-operations.md). A Docker/Compose-mode drill on Docker Desktop/WSL2 (2026-12-26) against Compose `postgres` also passed: backup `college_code_hub_20261226T052610Z.dump` (116,039 bytes) with `OK` SHA-256, fresh restore counts `migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`, `Submission_submittedAt_id_idx` present, 2 hidden test rows preserved, `--clean` restore and retention pruning passed, and `prisma migrate status` reported the schema up to date. Docker mode validates archives via container `pg_restore --list`. Repeat on the native Linux production host before sign-off.
- **Performance data access:** admin analytics aggregate large submission/grade datasets with parameterized SQL in PostgreSQL, and leaderboard rebuilds load large tables with flat raw SQL joined to small lookup tables in memory, with single-flight per-scope rebuild coalescing and cached timezone formatting. PostgreSQL remains the source of truth; Redis caches/dirty markers are invalidated best-effort and stale snapshots are recalculated from PostgreSQL. Measured plans, load results, and the single justified index are in [`performance.md`](performance.md).

## 7. Seed Strategy

### Implemented seed (Phases 1–6; unchanged in Phase 7)

`prisma/seed.ts` is idempotent, environment-driven, prints no passwords, and refuses to run when `NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=true`. It creates or updates:

- Super admin from `SEED_ADMIN_EMAIL`, `SEED_ADMIN_NAME`, and `SEED_ADMIN_PASSWORD`.
- Demo teacher (`teacher@collegecodehub.local`) and demo student (`student@collegecodehub.local`) accounts with `SEED_DEMO_PASSWORD`.
- CSE and ECE departments, all 8 semesters, the active `2026-2027` and inactive `2025-2026` academic sessions, two batches, and two courses for Semester 3.
- Active lab `LAB-PROG-1` with exactly one active `TeacherLabAssignment` for the demo teacher, plus draft lab `LAB-NET-1`.
- A lab batch, an active student lab enrollment from that batch, a weekly lab schedule, and a global announcement.
- Phase 3/4 coding content: published problem `Sum of Digits` (Python, C, C++, Java, and JavaScript starter templates plus visible and hidden tests), draft problem `Reverse a String`, and published whole-lab assignment `Loops and Number Basics` due 2027-01-15.
- Minimal college system settings (`college.name`, `college.timezone`, `college.academicSession`).

No fake submissions, `StudentProgress`, `AssignmentGrade`, `QuestionGrade`, `MarksAdjustment`, `Notification`, or `Leaderboard` rows are seeded, and no `leaderboard.weights` setting is seeded; those are created only by real runs/submissions through the worker, authorized grading actions, announcement/reminder jobs, leaderboard calculation/rebuilds, and admin weight updates. Existing account passwords are preserved when the seed is re-run. Phase 7 adds no new seed data or accounts; synthetic performance datasets are created only by the performance scripts in a dedicated test/perf database and are not part of the development seed.

### Later phases

Development seed data will expand to include real relational records:

- 4 departments (CSE, AI/ML, BCA, and one additional department).
- 6 physical labs, each with exactly one teacher.
- 6 teacher accounts, 12 batches, 60 students.
- Additional academic sessions, semesters, courses, schedules, batches, and enrollments.
- Additional public and lab-scoped problems with more templates/tests and draft/archived assignments with batch targeting.
- Real submissions, grades, notifications, and additional targeted announcements.

Seed data will be idempotent, environment-gated, and will not contain hard-coded dashboard statistics. Production deployment will not run the demo seed automatically.
