-- CreateEnum
CREATE TYPE "GradeStatus" AS ENUM ('PENDING', 'AUTO_GRADED', 'NEEDS_REVIEW', 'REVIEWED');

-- CreateTable
CREATE TABLE "AssignmentGrade" (
    "id" UUID NOT NULL,
    "assignmentId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "autoScore" INTEGER NOT NULL DEFAULT 0,
    "finalScore" INTEGER NOT NULL DEFAULT 0,
    "feedback" TEXT,
    "status" "GradeStatus" NOT NULL DEFAULT 'PENDING',
    "isLate" BOOLEAN NOT NULL DEFAULT false,
    "gradedById" UUID,
    "finalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssignmentGrade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionGrade" (
    "id" UUID NOT NULL,
    "assignmentGradeId" UUID NOT NULL,
    "assignmentQuestionId" UUID NOT NULL,
    "autoScore" INTEGER NOT NULL DEFAULT 0,
    "finalScore" INTEGER NOT NULL DEFAULT 0,
    "feedback" TEXT,
    "acceptedSubmissionId" UUID,
    "evaluatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionGrade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarksAdjustment" (
    "id" UUID NOT NULL,
    "assignmentGradeId" UUID,
    "questionGradeId" UUID,
    "previousScore" INTEGER NOT NULL,
    "newScore" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "adjustedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarksAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AssignmentGrade_assignmentId_studentId_key" ON "AssignmentGrade"("assignmentId", "studentId");

-- CreateIndex
CREATE INDEX "AssignmentGrade_assignmentId_status_idx" ON "AssignmentGrade"("assignmentId", "status");

-- CreateIndex
CREATE INDEX "AssignmentGrade_studentId_status_idx" ON "AssignmentGrade"("studentId", "status");

-- CreateIndex
CREATE INDEX "AssignmentGrade_gradedById_idx" ON "AssignmentGrade"("gradedById");

-- CreateIndex
CREATE UNIQUE INDEX "QuestionGrade_assignmentGradeId_assignmentQuestionId_key" ON "QuestionGrade"("assignmentGradeId", "assignmentQuestionId");

-- CreateIndex
CREATE INDEX "QuestionGrade_assignmentQuestionId_idx" ON "QuestionGrade"("assignmentQuestionId");

-- CreateIndex
CREATE INDEX "QuestionGrade_acceptedSubmissionId_idx" ON "QuestionGrade"("acceptedSubmissionId");

-- CreateIndex
CREATE INDEX "MarksAdjustment_assignmentGradeId_createdAt_idx" ON "MarksAdjustment"("assignmentGradeId", "createdAt");

-- CreateIndex
CREATE INDEX "MarksAdjustment_questionGradeId_createdAt_idx" ON "MarksAdjustment"("questionGradeId", "createdAt");

-- CreateIndex
CREATE INDEX "MarksAdjustment_adjustedById_createdAt_idx" ON "MarksAdjustment"("adjustedById", "createdAt");

-- AddForeignKey
ALTER TABLE "AssignmentGrade" ADD CONSTRAINT "AssignmentGrade_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssignmentGrade" ADD CONSTRAINT "AssignmentGrade_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssignmentGrade" ADD CONSTRAINT "AssignmentGrade_gradedById_fkey" FOREIGN KEY ("gradedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionGrade" ADD CONSTRAINT "QuestionGrade_assignmentGradeId_fkey" FOREIGN KEY ("assignmentGradeId") REFERENCES "AssignmentGrade"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionGrade" ADD CONSTRAINT "QuestionGrade_assignmentQuestionId_fkey" FOREIGN KEY ("assignmentQuestionId") REFERENCES "AssignmentQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionGrade" ADD CONSTRAINT "QuestionGrade_acceptedSubmissionId_fkey" FOREIGN KEY ("acceptedSubmissionId") REFERENCES "Submission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarksAdjustment" ADD CONSTRAINT "MarksAdjustment_assignmentGradeId_fkey" FOREIGN KEY ("assignmentGradeId") REFERENCES "AssignmentGrade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarksAdjustment" ADD CONSTRAINT "MarksAdjustment_questionGradeId_fkey" FOREIGN KEY ("questionGradeId") REFERENCES "QuestionGrade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarksAdjustment" ADD CONSTRAINT "MarksAdjustment_adjustedById_fkey" FOREIGN KEY ("adjustedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phase 5 domain checks
ALTER TABLE "AssignmentGrade" ADD CONSTRAINT "AssignmentGrade_scores_nonnegative_check" CHECK ("autoScore" >= 0 AND "finalScore" >= 0);
ALTER TABLE "AssignmentGrade" ADD CONSTRAINT "AssignmentGrade_finalized_check" CHECK (("status" = 'REVIEWED' AND "finalizedAt" IS NOT NULL AND "gradedById" IS NOT NULL) OR ("status" <> 'REVIEWED'));
ALTER TABLE "QuestionGrade" ADD CONSTRAINT "QuestionGrade_scores_nonnegative_check" CHECK ("autoScore" >= 0 AND "finalScore" >= 0);
ALTER TABLE "MarksAdjustment" ADD CONSTRAINT "MarksAdjustment_target_check" CHECK (("assignmentGradeId" IS NOT NULL) <> ("questionGradeId" IS NOT NULL));
ALTER TABLE "MarksAdjustment" ADD CONSTRAINT "MarksAdjustment_scores_nonnegative_check" CHECK ("previousScore" >= 0 AND "newScore" >= 0);
ALTER TABLE "MarksAdjustment" ADD CONSTRAINT "MarksAdjustment_reason_check" CHECK (char_length(btrim("reason")) >= 5);
