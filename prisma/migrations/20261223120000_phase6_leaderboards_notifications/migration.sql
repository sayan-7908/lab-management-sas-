-- CreateEnum
CREATE TYPE "LeaderboardScope" AS ENUM ('COLLEGE', 'DEPARTMENT', 'LAB');

-- CreateEnum
CREATE TYPE "LeaderboardPeriod" AS ENUM ('ALL_TIME', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('DEADLINE', 'ANNOUNCEMENT', 'GRADE', 'SUBMISSION', 'SYSTEM');

-- CreateTable
CREATE TABLE "Leaderboard" (
    "id" UUID NOT NULL,
    "scope" "LeaderboardScope" NOT NULL,
    "scopeId" TEXT NOT NULL,
    "period" "LeaderboardPeriod" NOT NULL,
    "periodKey" TEXT NOT NULL,
    "studentId" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "codingPoints" INTEGER NOT NULL,
    "assignmentPoints" INTEGER NOT NULL,
    "consistencyPoints" INTEGER NOT NULL,
    "easySolved" INTEGER NOT NULL,
    "mediumSolved" INTEGER NOT NULL,
    "hardSolved" INTEGER NOT NULL,
    "acceptanceRate" DOUBLE PRECISION NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Leaderboard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "announcementId" UUID,
    "dedupeKey" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Leaderboard_scope_scopeId_period_periodKey_studentId_key" ON "Leaderboard"("scope", "scopeId", "period", "periodKey", "studentId");

-- CreateIndex
CREATE INDEX "Leaderboard_scope_scopeId_period_periodKey_rank_idx" ON "Leaderboard"("scope", "scopeId", "period", "periodKey", "rank");

-- CreateIndex
CREATE INDEX "Leaderboard_studentId_idx" ON "Leaderboard"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_announcementId_idx" ON "Notification"("announcementId");

-- AddForeignKey
ALTER TABLE "Leaderboard" ADD CONSTRAINT "Leaderboard_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Phase 6 domain checks
ALTER TABLE "Leaderboard" ADD CONSTRAINT "Leaderboard_values_check" CHECK (
    "rank" >= 1
    AND "points" >= 0
    AND "codingPoints" >= 0
    AND "assignmentPoints" >= 0
    AND "consistencyPoints" >= 0
    AND "easySolved" >= 0
    AND "mediumSolved" >= 0
    AND "hardSolved" >= 0
    AND "acceptanceRate" >= 0
    AND "acceptanceRate" <= 100
);
ALTER TABLE "Leaderboard" ADD CONSTRAINT "Leaderboard_scopeId_periodKey_check" CHECK (
    char_length(btrim("scopeId")) > 0
    AND char_length(btrim("periodKey")) > 0
);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_link_check" CHECK (
    "link" IS NULL OR ("link" LIKE '/%' AND "link" NOT LIKE '//%')
);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_dedupeKey_nonempty_check" CHECK (
    "dedupeKey" IS NULL OR char_length(btrim("dedupeKey")) > 0
);
