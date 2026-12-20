import { spawnSync } from "node:child_process";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { verifyPassword } from "@/server/auth/password";
import { prisma } from "@/server/db/prisma";
import { currentDatabaseName, resetDatabase } from "../helpers/db";

const seedScript = path.resolve(process.cwd(), "prisma", "seed.ts");
const tsxCli = path.resolve(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");

interface SeedRunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runSeed(overrides: Record<string, string | undefined> = {}): SeedRunResult {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "test",
    SEED_ADMIN_EMAIL: "admin@test.collegecodehub.local",
    SEED_ADMIN_NAME: "Test Administrator",
    SEED_ADMIN_PASSWORD: "Admin#Password123",
    SEED_DEMO_PASSWORD: "Demo#Password123",
    ...overrides,
  };
  for (const key of Object.keys(env)) {
    if (env[key] === undefined) delete env[key];
  }

  const result = spawnSync(process.execPath, [tsxCli, seedScript], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
  });

  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

async function snapshotCounts() {
  const [
    users,
    departments,
    semesters,
    academicSessions,
    batches,
    courses,
    labs,
    assignments,
    activeAssignments,
    settings,
    students,
    teachers,
    labBatches,
    labEnrollments,
    labSchedules,
    announcements,
    problems,
    problemTemplates,
    testCases,
    assignmentRecords,
    assignmentBatches,
    assignmentQuestions,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.department.count(),
    prisma.semester.count(),
    prisma.academicSession.count(),
    prisma.batch.count(),
    prisma.course.count(),
    prisma.lab.count(),
    prisma.teacherLabAssignment.count(),
    prisma.teacherLabAssignment.count({ where: { unassignedAt: null } }),
    prisma.systemSetting.count(),
    prisma.student.count(),
    prisma.teacher.count(),
    prisma.labBatch.count(),
    prisma.labEnrollment.count(),
    prisma.labSchedule.count(),
    prisma.announcement.count(),
    prisma.problem.count(),
    prisma.problemTemplate.count(),
    prisma.testCase.count(),
    prisma.assignment.count(),
    prisma.assignmentBatch.count(),
    prisma.assignmentQuestion.count(),
  ]);
  return {
    users,
    departments,
    semesters,
    academicSessions,
    batches,
    courses,
    labs,
    assignments,
    activeAssignments,
    settings,
    students,
    teachers,
    labBatches,
    labEnrollments,
    labSchedules,
    announcements,
    problems,
    problemTemplates,
    testCases,
    assignmentRecords,
    assignmentBatches,
    assignmentQuestions,
  };
}

describe("database seed", () => {
  beforeEach(async () => {
    const databaseName = await currentDatabaseName();
    expect(databaseName).toMatch(/test/i);
    await resetDatabase();
  });

  it("refuses to run in production without explicit permission", async () => {
    const result = runSeed({
      NODE_ENV: "production",
      ALLOW_PRODUCTION_SEED: undefined,
    });

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toMatch(
      /Refusing to run the development seed in production/,
    );
    expect(await prisma.user.count()).toBe(0);
  });

  it("rejects invalid seed environment values", async () => {
    const result = runSeed({ SEED_ADMIN_PASSWORD: "weak" });

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toMatch(/Invalid seed environment/);
    expect(await prisma.user.count()).toBe(0);
  });

  it("seeds a complete minimal dataset and stays idempotent on re-run", async () => {
    const firstRun = runSeed();
    expect(firstRun.status, firstRun.stderr || firstRun.stdout).toBe(0);

    const expectedCounts = {
      users: 3,
      departments: 2,
      semesters: 8,
      academicSessions: 2,
      batches: 2,
      courses: 2,
      labs: 2,
      assignments: 1,
      activeAssignments: 1,
      settings: 3,
      students: 1,
      teachers: 1,
      labBatches: 1,
      labEnrollments: 1,
      labSchedules: 1,
      announcements: 1,
      problems: 2,
      problemTemplates: 3,
      testCases: 4,
      assignmentRecords: 1,
      assignmentBatches: 1,
      assignmentQuestions: 1,
    };
    expect(await snapshotCounts()).toEqual(expectedCounts);

    const usersAfterFirstRun = await prisma.user.findMany({
      orderBy: { email: "asc" },
    });
    expect(usersAfterFirstRun.map((user) => [user.email, user.role])).toEqual([
      ["admin@test.collegecodehub.local", "SUPER_ADMIN"],
      ["student@collegecodehub.local", "STUDENT"],
      ["teacher@collegecodehub.local", "TEACHER"],
    ]);
    for (const user of usersAfterFirstRun) {
      expect(user.mustChangePassword).toBe(false);
      expect(user.status).toBe("ACTIVE");
      expect(user.createdAt).toBeInstanceOf(Date);
    }

    const admin = usersAfterFirstRun.find((user) => user.role === "SUPER_ADMIN");
    const teacherUser = usersAfterFirstRun.find((user) => user.role === "TEACHER");
    const studentUser = usersAfterFirstRun.find((user) => user.role === "STUDENT");
    expect(admin).toBeDefined();
    expect(teacherUser).toBeDefined();
    expect(studentUser).toBeDefined();

    await expect(verifyPassword(admin!.passwordHash, "Admin#Password123")).resolves.toBe(
      true,
    );
    await expect(verifyPassword(teacherUser!.passwordHash, "Demo#Password123")).resolves.toBe(
      true,
    );
    await expect(verifyPassword(studentUser!.passwordHash, "Demo#Password123")).resolves.toBe(
      true,
    );

    const activeSession = await prisma.academicSession.findFirstOrThrow({
      where: { isActive: true },
    });
    expect(activeSession.name).toBe("2026-2027");

    const draftLab = await prisma.lab.findUniqueOrThrow({
      where: { code: "LAB-NET-1" },
    });
    expect(draftLab.status).toBe("DRAFT");

    const activeAssignment = await prisma.teacherLabAssignment.findFirstOrThrow({
      where: { unassignedAt: null },
      include: { lab: true, teacher: true },
    });
    expect(activeAssignment.lab.code).toBe("LAB-PROG-1");
    expect(activeAssignment.lab.status).toBe("ACTIVE");
    expect(activeAssignment.teacher.teacherId).toBe("TCH-0001");
    expect(activeAssignment.assignedById).toBe(admin!.id);

    const enrollment = await prisma.labEnrollment.findFirstOrThrow({
      include: { lab: true, student: true },
    });
    expect(enrollment.lab.code).toBe("LAB-PROG-1");
    expect(enrollment.student.studentId).toBe("STU-2026-0001");
    expect(enrollment.status).toBe("ACTIVE");
    expect(enrollment.source).toBe("BATCH");

    const schedule = await prisma.labSchedule.findFirstOrThrow();
    expect(schedule.dayOfWeek).toBe(1);
    expect(schedule.startTime).toBe("09:00");
    expect(schedule.endTime).toBe("11:00");
    expect(schedule.isActive).toBe(true);

    const announcement = await prisma.announcement.findFirstOrThrow();
    expect(announcement.audience).toBe("ALL");
    expect(announcement.createdById).toBe(admin!.id);

    const settings = await prisma.systemSetting.findMany({ orderBy: { key: "asc" } });
    expect(settings.map((setting) => setting.key)).toEqual([
      "college.academicSession",
      "college.name",
      "college.timezone",
    ]);

    const seededAssignment = await prisma.assignment.findFirstOrThrow({
      where: { title: "Loops and Number Basics" },
      include: {
        batches: true,
        questions: {
          include: {
            problem: { include: { templates: true, testCases: true } },
          },
        },
      },
    });
    expect(seededAssignment.labId).toBe(activeAssignment.lab.id);
    expect(seededAssignment.status).toBe("PUBLISHED");
    expect(seededAssignment.batches).toHaveLength(1);
    expect(seededAssignment.questions).toHaveLength(1);
    expect(seededAssignment.questions[0]?.problem.title).toBe("Sum of Digits");
    expect(seededAssignment.questions[0]?.problem.templates.length).toBeGreaterThanOrEqual(1);
    expect(
      seededAssignment.questions[0]?.problem.testCases.some((test) => !test.isHidden),
    ).toBe(true);
    expect(
      seededAssignment.questions[0]?.problem.testCases.some((test) => test.isHidden),
    ).toBe(true);

    const draftProblem = await prisma.problem.findUniqueOrThrow({
      where: { slug: "reverse-a-string" },
    });
    expect(draftProblem.status).toBe("DRAFT");
    expect(draftProblem.labId).toBe(activeAssignment.lab.id);

    // Second run must not duplicate rows or overwrite existing passwords.
    const secondRun = runSeed();
    expect(secondRun.status, secondRun.stderr || secondRun.stdout).toBe(0);
    expect(await snapshotCounts()).toEqual(expectedCounts);

    const usersAfterSecondRun = await prisma.user.findMany({
      orderBy: { email: "asc" },
    });
    expect(usersAfterSecondRun.map((user) => user.id)).toEqual(
      usersAfterFirstRun.map((user) => user.id),
    );
    expect(usersAfterSecondRun.map((user) => user.passwordHash)).toEqual(
      usersAfterFirstRun.map((user) => user.passwordHash),
    );
    expect(usersAfterSecondRun.map((user) => user.createdAt.toISOString())).toEqual(
      usersAfterFirstRun.map((user) => user.createdAt.toISOString()),
    );

    const assignmentAfterSecondRun = await prisma.teacherLabAssignment.findFirstOrThrow({
      where: { unassignedAt: null },
    });
    expect(assignmentAfterSecondRun.id).toBe(activeAssignment.id);
  }, 60_000);
});
