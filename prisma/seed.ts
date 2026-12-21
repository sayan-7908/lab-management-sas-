import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { getDefaultStarterCode } from "../src/lib/languages";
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
  // Phase 3 demo question bank and assignment
  // -------------------------------------------------------------------------
  const publishedProblem = await prisma.problem.upsert({
    where: { slug: "sum-of-digits" },
    update: {
      title: "Sum of Digits",
      description:
        "Given a non-negative integer n, compute the sum of its decimal digits.",
      inputFormat: "A single line containing integer n.",
      outputFormat: "Print the sum of the digits of n.",
      constraints: "0 <= n <= 10^9",
      difficulty: "EASY",
      visibility: "LAB",
      status: "PUBLISHED",
      labId: lab.id,
      createdById: teacherUser.id,
      timeLimitMs: 1000,
      memoryLimitKb: 65536,
    },
    create: {
      slug: "sum-of-digits",
      title: "Sum of Digits",
      description:
        "Given a non-negative integer n, compute the sum of its decimal digits.",
      inputFormat: "A single line containing integer n.",
      outputFormat: "Print the sum of the digits of n.",
      constraints: "0 <= n <= 10^9",
      difficulty: "EASY",
      visibility: "LAB",
      status: "PUBLISHED",
      labId: lab.id,
      createdById: teacherUser.id,
      timeLimitMs: 1000,
      memoryLimitKb: 65536,
    },
  });

  await prisma.problemTemplate.upsert({
    where: {
      problemId_language: {
        problemId: publishedProblem.id,
        language: "PYTHON",
      },
    },
    update: {
      starterCode:
        "def sum_of_digits(n: int) -> int:\n    # Write your solution here\n    pass\n",
    },
    create: {
      problemId: publishedProblem.id,
      language: "PYTHON",
      starterCode:
        "def sum_of_digits(n: int) -> int:\n    # Write your solution here\n    pass\n",
    },
  });
  await prisma.problemTemplate.upsert({
    where: {
      problemId_language: {
        problemId: publishedProblem.id,
        language: "CPP",
      },
    },
    update: {
      starterCode:
        "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
    },
    create: {
      problemId: publishedProblem.id,
      language: "CPP",
      starterCode:
        "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
    },
  });
  for (const language of ["C", "JAVA", "JAVASCRIPT"] as const) {
    const starterCode = getDefaultStarterCode(language);
    await prisma.problemTemplate.upsert({
      where: {
        problemId_language: {
          problemId: publishedProblem.id,
          language,
        },
      },
      update: { starterCode },
      create: { problemId: publishedProblem.id, language, starterCode },
    });
  }

  const publishedProblemCases = [
    {
      order: 1,
      input: "12345\n",
      expectedOutput: "15\n",
      explanation: "1 + 2 + 3 + 4 + 5 = 15",
      isHidden: false,
    },
    {
      order: 2,
      input: "9080\n",
      expectedOutput: "17\n",
      explanation: "9 + 0 + 8 + 0 = 17",
      isHidden: true,
    },
  ];
  for (const testCase of publishedProblemCases) {
    await prisma.testCase.upsert({
      where: {
        problemId_order: {
          problemId: publishedProblem.id,
          order: testCase.order,
        },
      },
      update: testCase,
      create: { problemId: publishedProblem.id, ...testCase },
    });
  }

  const draftProblem = await prisma.problem.upsert({
    where: { slug: "reverse-a-string" },
    update: {
      title: "Reverse a String",
      description:
        "Given a string s, print the string in reverse order without using a built-in reverse helper.",
      inputFormat: "A single line containing string s.",
      outputFormat: "Print the reversed string.",
      constraints: "1 <= |s| <= 1000",
      difficulty: "MEDIUM",
      visibility: "LAB",
      status: "DRAFT",
      labId: lab.id,
      createdById: teacherUser.id,
      timeLimitMs: 2000,
      memoryLimitKb: 131072,
    },
    create: {
      slug: "reverse-a-string",
      title: "Reverse a String",
      description:
        "Given a string s, print the string in reverse order without using a built-in reverse helper.",
      inputFormat: "A single line containing string s.",
      outputFormat: "Print the reversed string.",
      constraints: "1 <= |s| <= 1000",
      difficulty: "MEDIUM",
      visibility: "LAB",
      status: "DRAFT",
      labId: lab.id,
      createdById: teacherUser.id,
      timeLimitMs: 2000,
      memoryLimitKb: 131072,
    },
  });

  await prisma.problemTemplate.upsert({
    where: {
      problemId_language: {
        problemId: draftProblem.id,
        language: "PYTHON",
      },
    },
    update: {
      starterCode:
        "def reverse_string(s: str) -> str:\n    # Write your solution here\n    pass\n",
    },
    create: {
      problemId: draftProblem.id,
      language: "PYTHON",
      starterCode:
        "def reverse_string(s: str) -> str:\n    # Write your solution here\n    pass\n",
    },
  });

  const draftProblemCases = [
    {
      order: 1,
      input: "college\n",
      expectedOutput: "egelloc\n",
      explanation: "The characters appear in reverse order.",
      isHidden: false,
    },
    {
      order: 2,
      input: "ab12\n",
      expectedOutput: "21ba\n",
      explanation: null,
      isHidden: true,
    },
  ];
  for (const testCase of draftProblemCases) {
    await prisma.testCase.upsert({
      where: {
        problemId_order: {
          problemId: draftProblem.id,
          order: testCase.order,
        },
      },
      update: testCase,
      create: { problemId: draftProblem.id, ...testCase },
    });
  }

  const seedAssignmentTitle = "Loops and Number Basics";
  const existingSeedAssignment = await prisma.assignment.findFirst({
    where: { labId: lab.id, title: seedAssignmentTitle },
    select: { id: true },
  });
  const seedAssignmentData = {
    labId: lab.id,
    createdById: teacherUser.id,
    courseId: course.id,
    title: seedAssignmentTitle,
    description:
      "Practice digit manipulation and basic control flow with one coding problem.",
    instructions:
      "Submit a solution in any supported language. Sample tests are visible; hidden tests are evaluated automatically after submission.",
    startAt: new Date("2026-12-01T00:00:00.000Z"),
    dueAt: new Date("2027-01-15T18:30:00.000Z"),
    status: "PUBLISHED" as const,
    allowLateSubmission: true,
    latePenaltyPercent: 10,
    publishedAt: new Date("2026-12-01T00:00:00.000Z"),
    archivedAt: null,
  };
  const seedAssignment = existingSeedAssignment
    ? await prisma.assignment.update({
        where: { id: existingSeedAssignment.id },
        data: seedAssignmentData,
      })
    : await prisma.assignment.create({ data: seedAssignmentData });

  await prisma.assignmentBatch.upsert({
    where: {
      assignmentId_batchId: {
        assignmentId: seedAssignment.id,
        batchId: batch.id,
      },
    },
    update: {},
    create: { assignmentId: seedAssignment.id, batchId: batch.id },
  });

  await prisma.assignmentQuestion.upsert({
    where: {
      assignmentId_problemId: {
        assignmentId: seedAssignment.id,
        problemId: publishedProblem.id,
      },
    },
    update: { order: 1, points: 20 },
    create: {
      assignmentId: seedAssignment.id,
      problemId: publishedProblem.id,
      order: 1,
      points: 20,
    },
  });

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
  console.log("  Demo data       : 2 departments, 2 sessions, 2 labs (1 active, 1 draft), lab batch/enrollment/schedule, 1 announcement, 2 problems (5 language templates on the published problem), 1 published assignment");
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
