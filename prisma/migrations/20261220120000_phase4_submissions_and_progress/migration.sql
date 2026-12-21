-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('PENDING', 'RUNNING', 'ACCEPTED', 'WRONG_ANSWER', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'COMPILATION_ERROR', 'RUNTIME_ERROR', 'SYSTEM_ERROR');

-- CreateTable
CREATE TABLE "Submission" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "problemId" UUID NOT NULL,
    "assignmentQuestionId" UUID,
    "labId" UUID,
    "language" "Language" NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "customInput" TEXT,
    "isRunOnly" BOOLEAN NOT NULL DEFAULT false,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'PENDING',
    "judgeToken" TEXT,
    "compileOutput" TEXT,
    "stdout" TEXT,
    "stderr" TEXT,
    "executionTimeMs" INTEGER,
    "memoryKb" INTEGER,
    "passedTests" INTEGER,
    "totalTests" INTEGER,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubmissionResult" (
    "id" UUID NOT NULL,
    "submissionId" UUID NOT NULL,
    "testCaseId" UUID,
    "order" INTEGER NOT NULL,
    "verdict" "SubmissionStatus" NOT NULL,
    "isHiddenSnapshot" BOOLEAN NOT NULL,
    "executionTimeMs" INTEGER,
    "memoryKb" INTEGER,
    "stdout" TEXT,
    "stderr" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubmissionResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentProgress" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "problemId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ATTEMPTED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "acceptedCount" INTEGER NOT NULL DEFAULT 0,
    "bestSubmissionId" UUID,
    "firstSolvedAt" TIMESTAMP(3),
    "lastAttemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentProgress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Submission_studentId_submittedAt_idx" ON "Submission"("studentId", "submittedAt");

-- CreateIndex
CREATE INDEX "Submission_problemId_status_idx" ON "Submission"("problemId", "status");

-- CreateIndex
CREATE INDEX "Submission_assignmentQuestionId_idx" ON "Submission"("assignmentQuestionId");

-- CreateIndex
CREATE INDEX "Submission_labId_submittedAt_idx" ON "Submission"("labId", "submittedAt");

-- CreateIndex
CREATE INDEX "Submission_status_idx" ON "Submission"("status");

-- CreateIndex
CREATE INDEX "SubmissionResult_submissionId_idx" ON "SubmissionResult"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "SubmissionResult_submissionId_order_key" ON "SubmissionResult"("submissionId", "order");

-- CreateIndex
CREATE INDEX "StudentProgress_studentId_status_idx" ON "StudentProgress"("studentId", "status");

-- CreateIndex
CREATE INDEX "StudentProgress_problemId_idx" ON "StudentProgress"("problemId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentProgress_studentId_problemId_key" ON "StudentProgress"("studentId", "problemId");

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_assignmentQuestionId_fkey" FOREIGN KEY ("assignmentQuestionId") REFERENCES "AssignmentQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionResult" ADD CONSTRAINT "SubmissionResult_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionResult" ADD CONSTRAINT "SubmissionResult_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "TestCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProgress" ADD CONSTRAINT "StudentProgress_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProgress" ADD CONSTRAINT "StudentProgress_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProgress" ADD CONSTRAINT "StudentProgress_bestSubmissionId_fkey" FOREIGN KEY ("bestSubmissionId") REFERENCES "Submission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Phase 4 domain checks (reviewed raw SQL)
ALTER TABLE "Submission"
  ADD CONSTRAINT "Submission_source_code_check"
  CHECK (char_length("sourceCode") > 0);

ALTER TABLE "Submission"
  ADD CONSTRAINT "Submission_custom_input_run_only_check"
  CHECK ("customInput" IS NULL OR "isRunOnly" = true);

ALTER TABLE "Submission"
  ADD CONSTRAINT "Submission_metrics_check"
  CHECK (
    ("executionTimeMs" IS NULL OR "executionTimeMs" >= 0)
    AND ("memoryKb" IS NULL OR "memoryKb" >= 0)
    AND ("passedTests" IS NULL OR "passedTests" >= 0)
    AND ("totalTests" IS NULL OR "totalTests" >= 0)
    AND (
      "passedTests" IS NULL
      OR "totalTests" IS NULL
      OR "passedTests" <= "totalTests"
    )
  );

ALTER TABLE "Submission"
  ADD CONSTRAINT "Submission_timeline_check"
  CHECK (
    ("startedAt" IS NULL OR "startedAt" >= "submittedAt")
    AND (
      "completedAt" IS NULL
      OR "completedAt" >= COALESCE("startedAt", "submittedAt")
    )
  );

ALTER TABLE "SubmissionResult"
  ADD CONSTRAINT "SubmissionResult_order_check"
  CHECK ("order" >= 1);

ALTER TABLE "SubmissionResult"
  ADD CONSTRAINT "SubmissionResult_metrics_check"
  CHECK (
    ("executionTimeMs" IS NULL OR "executionTimeMs" >= 0)
    AND ("memoryKb" IS NULL OR "memoryKb" >= 0)
  );

ALTER TABLE "StudentProgress"
  ADD CONSTRAINT "StudentProgress_status_check"
  CHECK ("status" IN ('ATTEMPTED', 'SOLVED'));

ALTER TABLE "StudentProgress"
  ADD CONSTRAINT "StudentProgress_attempts_check"
  CHECK (
    "attempts" >= 0
    AND "acceptedCount" >= 0
    AND "acceptedCount" <= "attempts"
  );

ALTER TABLE "StudentProgress"
  ADD CONSTRAINT "StudentProgress_solved_check"
  CHECK (
    "status" <> 'SOLVED'
    OR ("acceptedCount" > 0 AND "firstSolvedAt" IS NOT NULL)
  );
