import type { Role, UserStatus } from "@prisma/client";
import { hashPassword } from "@/server/auth/password";
import { prisma } from "@/server/db/prisma";

export const TEST_PASSWORD = "Test#Password123";

const APP_TABLES = [
  "AuditLog",
  "SystemSetting",
  "Notification",
  "Leaderboard",
  "Announcement",
  "MarksAdjustment",
  "QuestionGrade",
  "AssignmentGrade",
  "SubmissionResult",
  "Submission",
  "StudentProgress",
  "TestCase",
  "ProblemTemplate",
  "AssignmentQuestion",
  "AssignmentBatch",
  "Assignment",
  "Problem",
  "LabSchedule",
  "LabEnrollment",
  "LabBatch",
  "TeacherLabAssignment",
  "Student",
  "Teacher",
  "Lab",
  "Course",
  "Batch",
  "Department",
  "Semester",
  "AcademicSession",
  "User",
] as const;

const TRUNCATE_SQL = `TRUNCATE TABLE ${APP_TABLES.map((table) => `"${table}"`).join(
  ", ",
)} RESTART IDENTITY CASCADE`;

/** Wipes every application table in the dedicated test database. */
export async function resetDatabase(): Promise<void> {
  const databaseName = await currentDatabaseName();
  if (!/test/i.test(databaseName)) {
    throw new Error(
      `Refusing to reset non-test database "${databaseName}". Check TEST_DATABASE_URL.`,
    );
  }
  await prisma.$executeRawUnsafe(TRUNCATE_SQL);
}

export async function currentDatabaseName(): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ name: string }>>`
    SELECT current_database() AS name
  `;
  return rows[0]?.name ?? "";
}

export interface CreateTestUserOptions {
  email: string;
  name?: string;
  role?: Role;
  password?: string;
  status?: UserStatus;
  mustChangePassword?: boolean;
  deletedAt?: Date | null;
  failedLoginAttempts?: number;
  lockedUntil?: Date | null;
  sessionVersion?: number;
}

export async function createTestUser(options: CreateTestUserOptions) {
  const password = options.password ?? TEST_PASSWORD;
  const passwordHash = await hashPassword(password);
  const user = await prisma.user.create({
    data: {
      name: options.name ?? "Test User",
      email: options.email.toLowerCase(),
      passwordHash,
      role: options.role ?? "STUDENT",
      status: options.status ?? "ACTIVE",
      mustChangePassword: options.mustChangePassword ?? false,
      deletedAt: options.deletedAt ?? null,
      failedLoginAttempts: options.failedLoginAttempts ?? 0,
      lockedUntil: options.lockedUntil ?? null,
      sessionVersion: options.sessionVersion ?? 0,
    },
  });
  return { user, password };
}

/** Creates the minimal academic reference data needed by most tests. */
export async function createReferenceData(options?: { activeSession?: boolean }) {
  const activeSession = options?.activeSession ?? true;
  const session = await prisma.academicSession.create({
    data: {
      name: "2026-2027",
      startDate: new Date("2026-07-01T00:00:00.000Z"),
      endDate: new Date("2027-06-30T00:00:00.000Z"),
      isActive: activeSession,
    },
  });
  const semester = await prisma.semester.create({
    data: { number: 3, label: "Semester 3" },
  });
  const department = await prisma.department.create({
    data: { code: "CSE", name: "Computer Science and Engineering" },
  });
  const batch = await prisma.batch.create({
    data: {
      code: "2026-CSE-A",
      name: "CSE Batch A (2026)",
      departmentId: department.id,
      admissionYear: 2026,
      entrySessionId: session.id,
    },
  });
  return { session, semester, department, batch };
}
