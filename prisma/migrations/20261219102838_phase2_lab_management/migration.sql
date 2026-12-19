-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ACTIVE', 'DROPPED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "EnrollmentSource" AS ENUM ('BATCH', 'MANUAL');

-- CreateEnum
CREATE TYPE "AnnouncementAudience" AS ENUM ('ALL', 'ROLE', 'DEPARTMENT', 'LAB');

-- CreateTable
CREATE TABLE "LabBatch" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "academicSessionId" UUID NOT NULL,
    "assignedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabEnrollment" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "academicSessionId" UUID NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "source" "EnrollmentSource" NOT NULL DEFAULT 'MANUAL',
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "droppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabSchedule" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "batchId" UUID,
    "courseId" UUID,
    "academicSessionId" UUID NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "startTime" VARCHAR(5) NOT NULL,
    "endTime" VARCHAR(5) NOT NULL,
    "room" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" "AnnouncementAudience" NOT NULL,
    "role" "Role",
    "departmentId" UUID,
    "labId" UUID,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LabBatch_labId_academicSessionId_idx" ON "LabBatch"("labId", "academicSessionId");

-- CreateIndex
CREATE INDEX "LabBatch_batchId_idx" ON "LabBatch"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "LabBatch_labId_batchId_academicSessionId_key" ON "LabBatch"("labId", "batchId", "academicSessionId");

-- CreateIndex
CREATE INDEX "LabEnrollment_labId_status_idx" ON "LabEnrollment"("labId", "status");

-- CreateIndex
CREATE INDEX "LabEnrollment_studentId_status_idx" ON "LabEnrollment"("studentId", "status");

-- CreateIndex
CREATE INDEX "LabEnrollment_batchId_idx" ON "LabEnrollment"("batchId");

-- CreateIndex
CREATE INDEX "LabEnrollment_academicSessionId_idx" ON "LabEnrollment"("academicSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "LabEnrollment_labId_studentId_academicSessionId_key" ON "LabEnrollment"("labId", "studentId", "academicSessionId");

-- CreateIndex
CREATE INDEX "LabSchedule_labId_dayOfWeek_idx" ON "LabSchedule"("labId", "dayOfWeek");

-- CreateIndex
CREATE INDEX "LabSchedule_academicSessionId_idx" ON "LabSchedule"("academicSessionId");

-- CreateIndex
CREATE INDEX "Announcement_audience_publishedAt_idx" ON "Announcement"("audience", "publishedAt");

-- CreateIndex
CREATE INDEX "Announcement_publishedAt_idx" ON "Announcement"("publishedAt");

-- CreateIndex
CREATE INDEX "Announcement_departmentId_idx" ON "Announcement"("departmentId");

-- CreateIndex
CREATE INDEX "Announcement_labId_idx" ON "Announcement"("labId");

-- AddForeignKey
ALTER TABLE "LabBatch" ADD CONSTRAINT "LabBatch_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabBatch" ADD CONSTRAINT "LabBatch_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabBatch" ADD CONSTRAINT "LabBatch_academicSessionId_fkey" FOREIGN KEY ("academicSessionId") REFERENCES "AcademicSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabBatch" ADD CONSTRAINT "LabBatch_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabEnrollment" ADD CONSTRAINT "LabEnrollment_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabEnrollment" ADD CONSTRAINT "LabEnrollment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabEnrollment" ADD CONSTRAINT "LabEnrollment_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabEnrollment" ADD CONSTRAINT "LabEnrollment_academicSessionId_fkey" FOREIGN KEY ("academicSessionId") REFERENCES "AcademicSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabSchedule" ADD CONSTRAINT "LabSchedule_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabSchedule" ADD CONSTRAINT "LabSchedule_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabSchedule" ADD CONSTRAINT "LabSchedule_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabSchedule" ADD CONSTRAINT "LabSchedule_academicSessionId_fkey" FOREIGN KEY ("academicSessionId") REFERENCES "AcademicSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phase 2 domain checks (reviewed raw SQL)
ALTER TABLE "LabEnrollment"
  ADD CONSTRAINT "LabEnrollment_dropped_at_check"
  CHECK (
    ("status" = 'ACTIVE' AND "droppedAt" IS NULL)
    OR ("status" <> 'ACTIVE' AND "droppedAt" IS NOT NULL)
  );

ALTER TABLE "LabSchedule"
  ADD CONSTRAINT "LabSchedule_day_of_week_check"
  CHECK ("dayOfWeek" BETWEEN 1 AND 7);

ALTER TABLE "LabSchedule"
  ADD CONSTRAINT "LabSchedule_time_format_check"
  CHECK (
    "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "startTime" < "endTime"
  );

ALTER TABLE "Announcement"
  ADD CONSTRAINT "Announcement_audience_target_check"
  CHECK (
    ("audience" = 'ALL' AND "role" IS NULL AND "departmentId" IS NULL AND "labId" IS NULL)
    OR ("audience" = 'ROLE' AND "role" IS NOT NULL AND "departmentId" IS NULL AND "labId" IS NULL)
    OR ("audience" = 'DEPARTMENT' AND "role" IS NULL AND "departmentId" IS NOT NULL AND "labId" IS NULL)
    OR ("audience" = 'LAB' AND "role" IS NULL AND "departmentId" IS NULL AND "labId" IS NOT NULL)
  );

ALTER TABLE "Announcement"
  ADD CONSTRAINT "Announcement_priority_check"
  CHECK ("priority" IN ('NORMAL', 'IMPORTANT', 'URGENT'));

ALTER TABLE "Announcement"
  ADD CONSTRAINT "Announcement_expiry_check"
  CHECK ("expiresAt" IS NULL OR "expiresAt" > "publishedAt");
