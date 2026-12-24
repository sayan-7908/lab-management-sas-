import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import type { AdminServiceContext } from "@/server/services/admin/shared";
import {
  getAdminLeaderboard,
  getAdminLeaderboardOptions,
  getStudentLeaderboard,
  getStudentLeaderboardOptions,
  getTeacherLeaderboard,
  invalidateLeaderboardCache,
  markLeaderboardDirty,
  rebuildLeaderboardsAsAdmin,
  rebuildLeaderboardSnapshots,
  updateLeaderboardWeights,
} from "@/server/services/leaderboards";
import { resetDatabase } from "../helpers/db";
import {
  createProblemFixture,
  createAssignmentFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";
import { createSubmission } from "../helpers/grading";

const FIXED_NOW = new Date("2026-12-23T12:00:00.000Z");

function adminContext(actorId: string): AdminServiceContext {
  return {
    actorId,
    actorRole: "SUPER_ADMIN",
    ipAddress: "203.0.113.20",
    userAgent: "Vitest/Leaderboard",
    requestId: "leaderboard-test-request",
  };
}

async function setupLeaderboardWorld() {
  const world = await setupTeachingWorld();
  const ece = await prisma.department.create({
    data: { code: "ECE", name: "Electronics and Communication Engineering" },
  });

  const studentA = await createStudentAccount({
    email: "lb-student-a@test.local",
    name: "Aarav Alpha",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "LB-1001",
    rollNumber: "LB-001",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentA.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentB = await createStudentAccount({
    email: "lb-student-b@test.local",
    name: "Bhavna Beta",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "LB-1002",
    rollNumber: "LB-002",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentB.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentC = await createStudentAccount({
    email: "lb-student-c@test.local",
    name: "Chirag Gamma",
    departmentId: ece.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "LB-1003",
    rollNumber: "LB-003",
  });
  await enrollStudentInLab({
    labId: world.secondLab.id,
    studentId: studentC.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentD = await createStudentAccount({
    email: "lb-student-d@test.local",
    name: "Diya Delta",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "LB-1004",
    rollNumber: null,
  });

  const problemOptions = {
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    status: "PUBLISHED" as const,
    visibility: "LAB" as const,
  };
  const problemOldNov = await createProblemFixture({
    ...problemOptions,
    title: "Leaderboard November Easy",
    slug: "lb-november-easy",
    difficulty: "EASY",
  });
  const problemEasy = await createProblemFixture({
    ...problemOptions,
    title: "Leaderboard Easy",
    slug: "lb-easy",
    difficulty: "EASY",
  });
  const problemMedium = await createProblemFixture({
    ...problemOptions,
    title: "Leaderboard Medium",
    slug: "lb-medium",
    difficulty: "MEDIUM",
  });
  const problemHard = await createProblemFixture({
    ...problemOptions,
    title: "Leaderboard Hard",
    slug: "lb-hard",
    difficulty: "HARD",
  });
  const problemRunOnly = await createProblemFixture({
    ...problemOptions,
    title: "Leaderboard Run Only",
    slug: "lb-run-only",
    difficulty: "HARD",
  });
  const problemLabB = await createProblemFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    status: "PUBLISHED",
    visibility: "LAB",
    title: "Leaderboard Beta Easy",
    slug: "lb-beta-easy",
    difficulty: "EASY",
  });

  const assignment = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Leaderboard Assignment",
    status: "PUBLISHED",
    startAt: new Date("2026-12-01T00:00:00.000Z"),
    dueAt: new Date("2026-12-22T12:00:00.000Z"),
    batchIds: [world.batch.id],
    questions: [
      { problemId: problemEasy.id, points: 20, order: 1 },
      { problemId: problemMedium.id, points: 30, order: 2 },
    ],
  });

  const acceptedA = [
    {
      problemId: problemOldNov.id,
      submittedAt: new Date("2026-11-15T06:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemEasy.id,
      submittedAt: new Date("2026-12-22T06:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemEasy.id,
      submittedAt: new Date("2026-12-23T06:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemMedium.id,
      submittedAt: new Date("2026-12-23T07:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemMedium.id,
      submittedAt: new Date("2026-12-23T07:30:00.000Z"),
      status: "WRONG_ANSWER" as const,
    },
    {
      problemId: problemHard.id,
      submittedAt: new Date("2026-12-23T08:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemHard.id,
      submittedAt: new Date("2026-12-23T09:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
  ];
  for (const submission of acceptedA) {
    await createSubmission({
      studentId: studentA.student.id,
      ...submission,
    });
  }
  await createSubmission({
    studentId: studentA.student.id,
    problemId: problemRunOnly.id,
    status: "ACCEPTED",
    isRunOnly: true,
    submittedAt: new Date("2026-12-23T08:30:00.000Z"),
  });

  for (const submission of [
    {
      problemId: problemOldNov.id,
      submittedAt: new Date("2026-12-05T06:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemMedium.id,
      submittedAt: new Date("2026-12-21T06:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemMedium.id,
      submittedAt: new Date("2026-12-21T07:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
    {
      problemId: problemMedium.id,
      submittedAt: new Date("2026-12-22T06:00:00.000Z"),
      status: "WRONG_ANSWER" as const,
    },
    {
      problemId: problemEasy.id,
      submittedAt: new Date("2026-12-23T06:00:00.000Z"),
      status: "ACCEPTED" as const,
    },
  ]) {
    await createSubmission({
      studentId: studentB.student.id,
      ...submission,
    });
  }

  await createSubmission({
    studentId: studentC.student.id,
    problemId: problemLabB.id,
    status: "ACCEPTED",
    submittedAt: new Date("2026-12-22T06:00:00.000Z"),
  });
  await createSubmission({
    studentId: studentC.student.id,
    problemId: problemLabB.id,
    status: "WRONG_ANSWER",
    submittedAt: new Date("2026-12-22T07:00:00.000Z"),
  });

  await prisma.assignmentGrade.create({
    data: {
      assignmentId: assignment.id,
      studentId: studentA.student.id,
      autoScore: 40,
      finalScore: 40,
      status: "REVIEWED",
      gradedById: world.teacher.user.id,
      finalizedAt: FIXED_NOW,
    },
  });

  return {
    ...world,
    ece,
    studentA,
    studentB,
    studentC,
    studentD,
    problemOptions,
    problemOldNov,
    problemEasy,
    problemMedium,
    problemHard,
    problemRunOnly,
    problemLabB,
    assignment,
  };
}

describe("Phase 6 leaderboards", () => {
  beforeEach(async () => {
    await resetDatabase();
    await invalidateLeaderboardCache();
  });

  it("builds deterministic snapshots for every scope and period using the scoring formula", async () => {
    const world = await setupLeaderboardWorld();
    const summary = await rebuildLeaderboardSnapshots({ now: FIXED_NOW });
    expect(summary).toEqual({
      scopes: 5,
      periods: ["ALL_TIME", "WEEKLY", "MONTHLY"],
      snapshots: 33,
      computedAt: FIXED_NOW.toISOString(),
      periodKeys: {
        ALL_TIME: "ALL",
        WEEKLY: "2026-W52",
        MONTHLY: "2026-12",
      },
    });

    const stored = await prisma.leaderboard.findMany({
      where: { scope: "COLLEGE" },
      orderBy: [{ period: "asc" }, { rank: "asc" }],
    });
    expect(stored).toHaveLength(12);
    expect(new Set(stored.map((row) => row.computedAt.toISOString()))).toEqual(
      new Set([FIXED_NOW.toISOString()]),
    );
    expect(
      stored.filter((row) => row.period === "WEEKLY").every((row) => row.periodKey === "2026-W52"),
    ).toBe(true);
    expect(
      stored.filter((row) => row.period === "MONTHLY").every((row) => row.periodKey === "2026-12"),
    ).toBe(true);

    const allTime = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(allTime).toMatchObject({
      scope: "COLLEGE",
      scopeId: "COLLEGE",
      scopeName: "College-wide",
      scopeCode: null,
      period: "ALL_TIME",
      periodKey: "ALL",
      timeZone: "Asia/Kolkata",
      totalStudents: 4,
      limit: 50,
    });
    expect(allTime.entries.map((entry) => entry.student.studentId)).toEqual([
      "LB-1001",
      "LB-1002",
      "LB-1003",
      "LB-1004",
    ]);
    expect(allTime.entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4]);
    expect(allTime.entries[0]).toMatchObject({
      points: 140,
      codingPoints: 95,
      assignmentPoints: 40,
      consistencyPoints: 5,
      easySolved: 2,
      mediumSolved: 1,
      hardSolved: 1,
      acceptanceRate: 85.71,
      isCurrentStudent: false,
    });
    expect(allTime.entries[1]).toMatchObject({
      points: 50,
      codingPoints: 45,
      assignmentPoints: 0,
      consistencyPoints: 5,
      easySolved: 2,
      mediumSolved: 1,
      hardSolved: 0,
      acceptanceRate: 80,
    });
    expect(allTime.entries[2]).toMatchObject({
      points: 12,
      codingPoints: 10,
      assignmentPoints: 0,
      consistencyPoints: 2,
      acceptanceRate: 50,
    });
    expect(allTime.entries[3]).toMatchObject({
      points: 0,
      codingPoints: 0,
      assignmentPoints: 0,
      consistencyPoints: 0,
      acceptanceRate: 0,
    });

    const weekly = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "WEEKLY", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(weekly.periodKey).toBe("2026-W52");
    expect(weekly.entries[0]).toMatchObject({
      student: { studentId: "LB-1001", name: "Aarav Alpha", rollNumber: "LB-001" },
      points: 129,
      codingPoints: 85,
      assignmentPoints: 40,
      consistencyPoints: 4,
      easySolved: 1,
      mediumSolved: 1,
      hardSolved: 1,
      acceptanceRate: 83.33,
    });
    expect(weekly.entries[1]).toMatchObject({
      points: 39,
      codingPoints: 35,
      assignmentPoints: 0,
      consistencyPoints: 4,
      easySolved: 1,
      mediumSolved: 1,
      hardSolved: 0,
      acceptanceRate: 75,
    });

    const monthly = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "MONTHLY", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(monthly.periodKey).toBe("2026-12");
    expect(monthly.entries[0]?.points).toBe(129);
    expect(monthly.entries[1]).toMatchObject({
      points: 50,
      codingPoints: 45,
      consistencyPoints: 5,
      easySolved: 2,
      mediumSolved: 1,
      acceptanceRate: 80,
    });

    const labA = await getAdminLeaderboard(
      { scope: "LAB", scopeId: world.lab.id, period: "WEEKLY", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(labA).toMatchObject({
      scope: "LAB",
      scopeId: world.lab.id,
      scopeName: "Alpha Lab",
      scopeCode: "LAB-A",
      totalStudents: 2,
    });
    expect(labA.entries.map((entry) => entry.student.studentId)).toEqual([
      "LB-1001",
      "LB-1002",
    ]);

    const cse = await getAdminLeaderboard(
      { scope: "DEPARTMENT", scopeId: world.department.id, period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(cse.totalStudents).toBe(3);
    expect(cse.entries.map((entry) => entry.student.studentId)).toEqual([
      "LB-1001",
      "LB-1002",
      "LB-1004",
    ]);

    const ece = await getAdminLeaderboard(
      { scope: "DEPARTMENT", scopeId: world.ece.id, period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(ece.entries).toHaveLength(1);
    expect(ece.entries[0]).toMatchObject({
      rank: 1,
      points: 12,
      student: { studentId: "LB-1003" },
    });

    const limited = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "ALL_TIME", limit: 2 },
      { now: FIXED_NOW },
    );
    expect(limited.entries).toHaveLength(2);
    expect(limited.totalStudents).toBe(4);

    await expectAppError(
      getAdminLeaderboard(
        {
          scope: "DEPARTMENT",
          scopeId: "11111111-1111-4111-8111-111111111111",
          period: "ALL_TIME",
          limit: 50,
        },
        { now: FIXED_NOW },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getAdminLeaderboard(
        {
          scope: "LAB",
          scopeId: "not-a-uuid",
          period: "ALL_TIME",
          limit: 50,
        },
        { now: FIXED_NOW },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const options = await getAdminLeaderboardOptions();
    expect(options.departments.map((entry) => entry.code)).toEqual(["CSE", "ECE"]);
    expect(options.labs.map((entry) => entry.code)).toEqual(["LAB-A", "LAB-B"]);
  });

  it("refreshes stale snapshots after source data changes and cache invalidation", async () => {
    const world = await setupLeaderboardWorld();
    await rebuildLeaderboardSnapshots({ now: FIXED_NOW });
    const before = await getAdminLeaderboard(
      { scope: "LAB", scopeId: world.lab.id, period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(before.entries[1]?.points).toBe(50);

    await createSubmission({
      studentId: world.studentD.student.id,
      problemId: world.problemEasy.id,
      status: "ACCEPTED",
      submittedAt: new Date("2026-12-23T10:00:00.000Z"),
    });
    await markLeaderboardDirty();
    const later = new Date(FIXED_NOW.getTime() + 60_000);
    const after = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "WEEKLY", limit: 50 },
      { now: later, maxAgeMs: 1_000 },
    );
    const updated = after.entries.find(
      (entry) => entry.student.id === world.studentD.student.id,
    );
    expect(updated).toMatchObject({
      points: 12,
      codingPoints: 10,
      consistencyPoints: 2,
      acceptanceRate: 100,
    });
    expect(after.computedAt).toBe(later.toISOString());
  });

  it("uses the configured college timezone for weekly boundaries", async () => {
    const world = await setupTeachingWorld();
    const student = await createStudentAccount({
      email: "tz-student@test.local",
      name: "Timezone Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "TZ-1001",
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: student.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
    });
    const problem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Timezone Problem",
      slug: "timezone-problem",
      status: "PUBLISHED",
      visibility: "LAB",
      difficulty: "EASY",
    });
    // Sunday 19:00 UTC -> Monday 00:30 in Asia/Kolkata.
    await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "ACCEPTED",
      submittedAt: new Date("2026-12-20T19:00:00.000Z"),
    });

    const now = new Date("2026-12-23T12:00:00.000Z");
    await rebuildLeaderboardSnapshots({ now, scope: "COLLEGE", period: "WEEKLY" });
    const ist = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "WEEKLY", limit: 50 },
      { now },
    );
    expect(ist.timeZone).toBe("Asia/Kolkata");
    expect(ist.entries[0]).toMatchObject({
      points: 11,
      codingPoints: 10,
      consistencyPoints: 1,
    });

    await prisma.systemSetting.upsert({
      where: { key: "college.timezone" },
      create: { key: "college.timezone", value: "UTC" },
      update: { value: "UTC" },
    });
    await rebuildLeaderboardSnapshots({ now, scope: "COLLEGE", period: "WEEKLY" });
    const utc = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "WEEKLY", limit: 50 },
      { now },
    );
    expect(utc.timeZone).toBe("UTC");
    expect(utc.entries[0]).toMatchObject({
      points: 0,
      codingPoints: 0,
      consistencyPoints: 0,
      acceptanceRate: 0,
    });
  });

  it("enforces teacher, student, and admin scope boundaries with 404 for out-of-scope resources", async () => {
    const world = await setupLeaderboardWorld();
    await rebuildLeaderboardSnapshots({ now: FIXED_NOW });

    const teacherLab = await getTeacherLeaderboard(
      world.teacher.user.id,
      { scope: "LAB", scopeId: world.lab.id, period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(teacherLab.lab).toEqual({
      id: world.lab.id,
      code: "LAB-A",
      name: "Alpha Lab",
    });
    expect(teacherLab.entries.map((entry) => entry.student.studentId)).toEqual([
      "LB-1001",
      "LB-1002",
    ]);

    const teacherDefault = await getTeacherLeaderboard(
      world.teacher.user.id,
      { scope: "LAB", period: "WEEKLY", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(teacherDefault.scopeId).toBe(world.lab.id);

    const teacherCollege = await getTeacherLeaderboard(
      world.teacher.user.id,
      { scope: "COLLEGE", period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(teacherCollege.totalStudents).toBe(4);

    await expectAppError(
      getTeacherLeaderboard(
        world.teacher.user.id,
        { scope: "LAB", scopeId: world.secondLab.id, period: "ALL_TIME", limit: 50 },
        { now: FIXED_NOW },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getTeacherLeaderboard(
        world.teacherWithoutLab.user.id,
        { scope: "LAB", period: "ALL_TIME", limit: 50 },
        { now: FIXED_NOW },
      ),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );

    const secondTeacherBoard = await getTeacherLeaderboard(
      world.secondTeacher.user.id,
      { scope: "LAB", period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(secondTeacherBoard.entries.map((entry) => entry.student.studentId)).toEqual([
      "LB-1003",
    ]);

    const studentAView = await getStudentLeaderboard(
      world.studentA.user.id,
      { scope: "COLLEGE", period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(studentAView.ownStudentId).toBe(world.studentA.student.id);
    expect(studentAView.ownEntry).toMatchObject({
      rank: 1,
      points: 140,
      isCurrentStudent: true,
      student: { studentId: "LB-1001" },
    });
    expect(studentAView.entries.map((entry) => entry.isCurrentStudent)).toEqual([
      true,
      false,
      false,
      false,
    ]);

    const studentBLimited = await getStudentLeaderboard(
      world.studentB.user.id,
      { scope: "COLLEGE", period: "ALL_TIME", limit: 1 },
      { now: FIXED_NOW },
    );
    expect(studentBLimited.entries).toHaveLength(1);
    expect(studentBLimited.entries[0]?.isCurrentStudent).toBe(false);
    expect(studentBLimited.ownEntry).toMatchObject({
      rank: 2,
      points: 50,
      isCurrentStudent: true,
      student: { studentId: "LB-1002" },
    });

    const studentBDept = await getStudentLeaderboard(
      world.studentB.user.id,
      { scope: "DEPARTMENT", period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(studentBDept.scopeId).toBe(world.department.id);
    expect(studentBDept.entries.map((entry) => entry.student.studentId)).toEqual([
      "LB-1001",
      "LB-1002",
      "LB-1004",
    ]);
    await expectAppError(
      getStudentLeaderboard(
        world.studentB.user.id,
        { scope: "DEPARTMENT", scopeId: world.ece.id, period: "ALL_TIME", limit: 50 },
        { now: FIXED_NOW },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const studentBLab = await getStudentLeaderboard(
      world.studentB.user.id,
      { scope: "LAB", scopeId: world.lab.id, period: "WEEKLY", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(studentBLab.ownEntry).toMatchObject({
      rank: 2,
      points: 39,
      isCurrentStudent: true,
    });
    await expectAppError(
      getStudentLeaderboard(
        world.studentB.user.id,
        { scope: "LAB", scopeId: world.secondLab.id, period: "ALL_TIME", limit: 50 },
        { now: FIXED_NOW },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const options = await getStudentLeaderboardOptions(world.studentA.user.id);
    expect(options.department).toMatchObject({ id: world.department.id, code: "CSE" });
    expect(options.labs).toEqual([
      { id: world.lab.id, code: "LAB-A", name: "Alpha Lab" },
    ]);
  });

  it("updates weights with auditing and rebuilds snapshots", async () => {
    const world = await setupLeaderboardWorld();
    await rebuildLeaderboardSnapshots({ now: FIXED_NOW });
    const context = adminContext(world.admin.user.id);

    const result = await updateLeaderboardWeights({ easyPoints: 20 }, context);
    expect(result.previous.easyPoints).toBe(10);
    expect(result.weights).toMatchObject({
      easyPoints: 20,
      mediumPoints: 25,
      hardPoints: 50,
      assignmentMaxPoints: 50,
      streakPointsPerDay: 1,
      streakCapDays: 30,
      activeDayPoints: 1,
      activeDaysCap: 30,
    });

    const setting = await prisma.systemSetting.findUnique({
      where: { key: "leaderboard.weights" },
    });
    expect(setting?.value).toMatchObject({ easyPoints: 20, hardPoints: 50 });
    expect(setting?.updatedById).toBe(world.admin.user.id);

    const audits = await prisma.auditLog.findMany({
      where: { action: "LEADERBOARD_WEIGHTS_UPDATED" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorId: world.admin.user.id,
      entityType: "SystemSetting",
      entityId: "leaderboard.weights",
    });
    expect(audits[0]?.metadata).toMatchObject({
      before: { easyPoints: 10 },
      after: { easyPoints: 20 },
    });

    await rebuildLeaderboardSnapshots({ now: FIXED_NOW });
    const board = await getAdminLeaderboard(
      { scope: "COLLEGE", period: "ALL_TIME", limit: 50 },
      { now: FIXED_NOW },
    );
    expect(board.weights.easyPoints).toBe(20);
    expect(board.entries[0]).toMatchObject({
      codingPoints: 115,
      assignmentPoints: 40,
      consistencyPoints: 5,
      points: 160,
    });
  });

  it("rebuilds scoped snapshots with an audit entry and rejects unknown scopes", async () => {
    const world = await setupLeaderboardWorld();
    const context = adminContext(world.admin.user.id);

    const summary = await rebuildLeaderboardsAsAdmin(
      { scope: "LAB", scopeId: world.lab.id, period: "WEEKLY" },
      context,
    );
    expect(summary.scopes).toBe(1);
    expect(summary.periods).toEqual(["WEEKLY"]);
    expect(summary.snapshots).toBe(2);

    const audits = await prisma.auditLog.findMany({
      where: { action: "LEADERBOARDS_REBUILT" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorId: world.admin.user.id,
      entityType: "Leaderboard",
    });
    expect(audits[0]?.metadata).toMatchObject({
      scope: "LAB",
      scopeId: world.lab.id,
      period: "WEEKLY",
    });

    await expectAppError(
      rebuildLeaderboardsAsAdmin({ scope: "LAB" }, context),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      rebuildLeaderboardsAsAdmin(
        { scope: "DEPARTMENT", scopeId: "11111111-1111-4111-8111-111111111111" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    expect(
      await prisma.auditLog.count({ where: { action: "LEADERBOARDS_REBUILT" } }),
    ).toBe(1);
  });
});
