import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { emailSchema, passwordSchema } from "../src/lib/validations/auth";
import { hashPassword } from "../src/server/auth/password";

const prisma = new PrismaClient();

const seedEnvSchema = z.object({
  NODE_ENV: z.string().default("development"),
  ALLOW_PRODUCTION_SEED: z.string().optional(),
  SEED_ADMIN_EMAIL: emailSchema,
  SEED_ADMIN_NAME: z.string().trim().min(2).max(120),
  SEED_ADMIN_PASSWORD: passwordSchema,
  SEED_DEMO_PASSWORD: passwordSchema,
});

const DEMO_TEACHER_EMAIL = "teacher@collegecodehub.local";
const DEMO_STUDENT_EMAIL = "student@collegecodehub.local";

async function main(): Promise<void> {
  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid seed environment: ${details}`);
  }
  const env = parsed.data;

  if (env.NODE_ENV === "production" && env.ALLOW_PRODUCTION_SEED !== "true") {
    throw new Error(
      "Refusing to run the development seed in production. Set ALLOW_PRODUCTION_SEED=true only if you intend to bootstrap production data.",
    );
  }

  const [adminPasswordHash, demoPasswordHash] = await Promise.all([
    hashPassword(env.SEED_ADMIN_PASSWORD),
    hashPassword(env.SEED_DEMO_PASSWORD),
  ]);

  // -------------------------------------------------------------------------
  // Super admin
  // -------------------------------------------------------------------------
  const admin = await prisma.user.upsert({
    where: { email: env.SEED_ADMIN_EMAIL },
    update: {
      name: env.SEED_ADMIN_NAME,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      deletedAt: null,
    },
    create: {
      name: env.SEED_ADMIN_NAME,
      email: env.SEED_ADMIN_EMAIL,
      passwordHash: adminPasswordHash,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      mustChangePassword: false,
    },
  });

  // -------------------------------------------------------------------------
  // Reference data: active session, semesters, department, batch, course
  // -------------------------------------------------------------------------
  const sessionName = "2026-2027";
  await prisma.$transaction(async (tx) => {
    await tx.academicSession.updateMany({
      where: { name: { not: sessionName }, isActive: true },
      data: { isActive: false },
    });
    await tx.academicSession.upsert({
      where: { name: sessionName },
      update: {
        startDate: new Date("2026-07-01T00:00:00.000Z"),
        endDate: new Date("2027-06-30T00:00:00.000Z"),
        isActive: true,
      },
      create: {
        name: sessionName,
        startDate: new Date("2026-07-01T00:00:00.000Z"),
        endDate: new Date("2027-06-30T00:00:00.000Z"),
        isActive: true,
      },
    });
  });
  const activeSession = await prisma.academicSession.findUniqueOrThrow({
    where: { name: sessionName },
  });

  const semesters = [];
  for (let number = 1; number <= 8; number += 1) {
    const semester = await prisma.semester.upsert({
      where: { number },
      update: { label: `Semester ${number}` },
      create: { number, label: `Semester ${number}` },
    });
    semesters.push(semester);
  }
  const semesterThree = semesters[2];
  if (!semesterThree) throw new Error("Failed to create semester reference data.");

  const department = await prisma.department.upsert({
    where: { code: "CSE" },
    update: {
      name: "Computer Science and Engineering",
      shortName: "CSE",
      isActive: true,
    },
    create: {
      code: "CSE",
      name: "Computer Science and Engineering",
      shortName: "CSE",
      isActive: true,
    },
  });

  const batch = await prisma.batch.upsert({
    where: { code: "2026-CSE-A" },
    update: {
      name: "CSE Batch A (2026)",
      departmentId: department.id,
      admissionYear: 2026,
      entrySessionId: activeSession.id,
    },
    create: {
      code: "2026-CSE-A",
      name: "CSE Batch A (2026)",
      departmentId: department.id,
      admissionYear: 2026,
      entrySessionId: activeSession.id,
    },
  });

  const course = await prisma.course.upsert({
    where: { code: "CS201" },
    update: {
      name: "Data Structures",
      departmentId: department.id,
      semesterId: semesterThree.id,
      credits: 4,
      isActive: true,
    },
    create: {
      code: "CS201",
      name: "Data Structures",
      departmentId: department.id,
      semesterId: semesterThree.id,
      credits: 4,
      isActive: true,
    },
  });

  // Phase 2 demo reference data: a second department, a past session, an ECE
  // batch, and an ECE course to exercise filters, summaries, and archives.
  const electronicsDepartment = await prisma.department.upsert({
    where: { code: "ECE" },
    update: {
      name: "Electronics and Communication Engineering",
      shortName: "ECE",
      isActive: true,
    },
    create: {
      code: "ECE",
      name: "Electronics and Communication Engineering",
      shortName: "ECE",
      isActive: true,
    },
  });

  await prisma.academicSession.upsert({
    where: { name: "2025-2026" },
    update: {
      startDate: new Date("2025-07-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z"),
      isActive: false,
    },
    create: {
      name: "2025-2026",
      startDate: new Date("2025-07-01T00:00:00.000Z"),
      endDate: new Date("2026-06-30T00:00:00.000Z"),
      isActive: false,
    },
  });

  await prisma.batch.upsert({
    where: { code: "2026-ECE-A" },
    update: {
      name: "ECE Batch A (2026)",
      departmentId: electronicsDepartment.id,
      admissionYear: 2026,
      entrySessionId: activeSession.id,
    },
    create: {
      code: "2026-ECE-A",
      name: "ECE Batch A (2026)",
      departmentId: electronicsDepartment.id,
      admissionYear: 2026,
      entrySessionId: activeSession.id,
    },
  });

  await prisma.course.upsert({
    where: { code: "EC201" },
    update: {
      name: "Digital Logic Design",
      departmentId: electronicsDepartment.id,
      semesterId: semesterThree.id,
      credits: 3,
      isActive: true,
    },
    create: {
      code: "EC201",
      name: "Digital Logic Design",
      departmentId: electronicsDepartment.id,
      semesterId: semesterThree.id,
      credits: 3,
      isActive: true,
    },
  });

  // -------------------------------------------------------------------------
  // Demo teacher account and profile
  // -------------------------------------------------------------------------
  const teacherUser = await prisma.user.upsert({
    where: { email: DEMO_TEACHER_EMAIL },
    update: {
      name: "Dr. Ananya Sharma",
      role: "TEACHER",
      status: "ACTIVE",
      deletedAt: null,
    },
    create: {
      name: "Dr. Ananya Sharma",
      email: DEMO_TEACHER_EMAIL,
      passwordHash: demoPasswordHash,
      role: "TEACHER",
      status: "ACTIVE",
      mustChangePassword: false,
    },
  });

  const teacher = await prisma.teacher.upsert({
    where: { userId: teacherUser.id },
    update: {
      teacherId: "TCH-0001",
      departmentId: department.id,
      designation: "Assistant Professor",
    },
    create: {
      userId: teacherUser.id,
      teacherId: "TCH-0001",
      departmentId: department.id,
      designation: "Assistant Professor",
    },
  });

  // -------------------------------------------------------------------------
  // Demo student account and profile
  // -------------------------------------------------------------------------
  const studentUser = await prisma.user.upsert({
    where: { email: DEMO_STUDENT_EMAIL },
    update: {
      name: "Aarav Mehta",
      role: "STUDENT",
      status: "ACTIVE",
      deletedAt: null,
    },
    create: {
      name: "Aarav Mehta",
      email: DEMO_STUDENT_EMAIL,
      passwordHash: demoPasswordHash,
      role: "STUDENT",
      status: "ACTIVE",
      mustChangePassword: false,
    },
  });

  const student = await prisma.student.upsert({
    where: { userId: studentUser.id },
    update: {
      studentId: "STU-2026-0001",
      departmentId: department.id,
      currentSemesterId: semesterThree.id,
      batchId: batch.id,
      rollNumber: "26CS001",
      admissionYear: 2026,
    },
    create: {
      userId: studentUser.id,
      studentId: "STU-2026-0001",
      departmentId: department.id,
      currentSemesterId: semesterThree.id,
      batchId: batch.id,
      rollNumber: "26CS001",
      admissionYear: 2026,
    },
  });

  // -------------------------------------------------------------------------
  // Demo active lab with exactly one active responsible teacher
  // -------------------------------------------------------------------------
  const lab = await prisma.lab.upsert({
    where: { code: "LAB-PROG-1" },
    update: {
      name: "Programming Lab I",
      roomNumber: "A-204",
      capacity: 40,
      description:
        "Primary programming laboratory for data structures and algorithms practice.",
      status: "ACTIVE",
    },
    create: {
      code: "LAB-PROG-1",
      name: "Programming Lab I",
      roomNumber: "A-204",
      capacity: 40,
      description:
        "Primary programming laboratory for data structures and algorithms practice.",
      status: "ACTIVE",
    },
  });

  const existingActiveForLab = await prisma.teacherLabAssignment.findFirst({
    where: { labId: lab.id, unassignedAt: null },
    select: { id: true, teacherId: true },
  });

  if (!existingActiveForLab || existingActiveForLab.teacherId !== teacher.id) {
    await prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.teacherLabAssignment.updateMany({
        where: {
          unassignedAt: null,
          OR: [{ labId: lab.id }, { teacherId: teacher.id }],
        },
        data: { unassignedAt: now, reason: "Reassigned by seed" },
      });
      await tx.teacherLabAssignment.create({
        data: {
          labId: lab.id,
          teacherId: teacher.id,
          assignedById: admin.id,
          assignedAt: now,
          reason: "Initial seed assignment",
        },
      });
    });
  }

  // A second lab demonstrates the draft lifecycle without adding a second
  // active assignment; the single active lab remains LAB-PROG-1.
  await prisma.lab.upsert({
    where: { code: "LAB-NET-1" },
    update: {
      name: "Networking Lab",
      roomNumber: "B-108",
      capacity: 30,
      description:
        "Draft networking laboratory prepared for future routing and switching practicals.",
      status: "DRAFT",
    },
    create: {
      code: "LAB-NET-1",
      name: "Networking Lab",
      roomNumber: "B-108",
      capacity: 30,
      description:
        "Draft networking laboratory prepared for future routing and switching practicals.",
      status: "DRAFT",
    },
  });

  // -------------------------------------------------------------------------
  // Phase 2 demo lab operations: batch assignment, enrollment, schedule,
  // announcement
  // -------------------------------------------------------------------------
  await prisma.labBatch.upsert({
    where: {
      labId_batchId_academicSessionId: {
        labId: lab.id,
        batchId: batch.id,
        academicSessionId: activeSession.id,
      },
    },
    update: { assignedById: admin.id },
    create: {
      labId: lab.id,
      batchId: batch.id,
      academicSessionId: activeSession.id,
      assignedById: admin.id,
    },
  });

  await prisma.labEnrollment.upsert({
    where: {
      labId_studentId_academicSessionId: {
        labId: lab.id,
        studentId: student.id,
        academicSessionId: activeSession.id,
      },
    },
    update: {
      status: "ACTIVE",
      source: "BATCH",
      batchId: batch.id,
      droppedAt: null,
    },
    create: {
      labId: lab.id,
      studentId: student.id,
      batchId: batch.id,
      academicSessionId: activeSession.id,
      status: "ACTIVE",
      source: "BATCH",
    },
  });

  const existingSeedSchedule = await prisma.labSchedule.findFirst({
    where: {
      labId: lab.id,
      academicSessionId: activeSession.id,
      dayOfWeek: 1,
      startTime: "09:00",
      endTime: "11:00",
    },
    select: { id: true },
  });
  const seedScheduleData = {
    batchId: batch.id,
    courseId: course.id,
    room: "A-204",
    isActive: true,
  };
  if (existingSeedSchedule) {
    await prisma.labSchedule.update({
      where: { id: existingSeedSchedule.id },
      data: seedScheduleData,
    });
  } else {
    await prisma.labSchedule.create({
      data: {
        labId: lab.id,
        academicSessionId: activeSession.id,
        dayOfWeek: 1,
        startTime: "09:00",
        endTime: "11:00",
        ...seedScheduleData,
      },
    });
  }

  const announcementTitle = "Welcome to the 2026-2027 academic session";
  const existingSeedAnnouncement = await prisma.announcement.findFirst({
    where: { title: announcementTitle, createdById: admin.id },
    select: { id: true },
  });
  const seedAnnouncementData = {
    body: "Programming Lab I is scheduled every Monday from 09:00 to 11:00 in room A-204. Check the lab schedule for updates.",
    audience: "ALL" as const,
    role: null,
    departmentId: null,
    labId: null,
    priority: "NORMAL",
    publishedAt: new Date("2026-07-01T00:00:00.000Z"),
    expiresAt: new Date("2027-06-30T23:59:59.000Z"),
  };
  if (existingSeedAnnouncement) {
    await prisma.announcement.update({
      where: { id: existingSeedAnnouncement.id },
      data: { title: announcementTitle, ...seedAnnouncementData },
    });
  } else {
    await prisma.announcement.create({
      data: {
        title: announcementTitle,
        ...seedAnnouncementData,
        createdById: admin.id,
      },
    });
  }

  // -------------------------------------------------------------------------
  // Minimal system settings
  // -------------------------------------------------------------------------
  const settings: Array<{ key: string; value: string; description: string }> = [
    {
      key: "college.name",
      value: "College Code Hub Demo College",
      description: "Display name shown across the platform.",
    },
    {
      key: "college.timezone",
      value: "Asia/Kolkata",
      description: "Default timezone for dates, deadlines, and reports.",
    },
    {
      key: "college.academicSession",
      value: sessionName,
      description: "Current active academic session name.",
    },
  ];

  for (const setting of settings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {
        value: setting.value,
        description: setting.description,
        updatedById: admin.id,
      },
      create: {
        key: setting.key,
        value: setting.value,
        description: setting.description,
        updatedById: admin.id,
      },
    });
  }

  console.log("Seed complete.");
  console.log(`  Super admin     : ${admin.email} (password from SEED_ADMIN_PASSWORD)`);
  console.log(`  Demo teacher    : ${DEMO_TEACHER_EMAIL} (password from SEED_DEMO_PASSWORD)`);
  console.log(`  Demo student    : ${DEMO_STUDENT_EMAIL} (password from SEED_DEMO_PASSWORD)`);
  console.log("  Demo data       : 2 departments, 2 sessions, 2 labs (1 active, 1 draft), lab batch/enrollment/schedule, 1 announcement");
  console.log("  Existing account passwords are preserved when the seed is re-run.");
}

main()
  .catch((error) => {
    console.error("Seed failed.");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
