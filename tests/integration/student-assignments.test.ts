import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  getStudentAssignmentDetail,
  listStudentAssignments,
} from "@/server/services/student/assignments";
import { createTestUser, resetDatabase } from "../helpers/db";
import {
  addBatchToLab,
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";

describe("student assignment services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("lists only published assignments targeted to the student's active lab and batch", async () => {
    const world = await setupTeachingWorld();
    const batchB = await prisma.batch.create({
      data: {
        code: "2026-CSE-B",
        name: "CSE Batch B (2026)",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    await addBatchToLab({
      labId: world.lab.id,
      batchId: batchB.id,
      academicSessionId: world.session.id,
      adminId: world.admin.user.id,
    });

    const studentA = await createStudentAccount({
      email: "student-a@test.local",
      name: "Student A",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-0001",
      rollNumber: "26CS001",
    });
    const studentB = await createStudentAccount({
      email: "student-b@test.local",
      name: "Student B",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchB.id,
      studentCode: "STU-0002",
      rollNumber: "26CS002",
    });
    const droppedStudent = await createStudentAccount({
      email: "student-dropped@test.local",
      name: "Dropped Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-0003",
      rollNumber: "26CS003",
    });
    const otherLabStudent = await createStudentAccount({
      email: "student-other@test.local",
      name: "Other Lab Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-0004",
    });
    const noProfileUser = await createTestUser({
      email: "student-empty@test.local",
      name: "No Profile",
      role: "STUDENT",
    });

    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: studentA.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: studentB.student.id,
      batchId: batchB.id,
      academicSessionId: world.session.id,
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: droppedStudent.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
      status: "DROPPED",
    });
    await enrollStudentInLab({
      labId: world.secondLab.id,
      studentId: otherLabStudent.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
    });

    const problem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Student Visible Problem",
      status: "PUBLISHED",
      templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass\n" }],
      testCases: [
        {
          input: "visible-input\n",
          expectedOutput: "visible-output\n",
          explanation: "Shown to students.",
          isHidden: false,
        },
        {
          input: "hidden-secret-input\n",
          expectedOutput: "hidden-secret-output\n",
          explanation: "Never shown to students.",
          isHidden: true,
        },
      ],
    });
    const otherProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Student Problem",
      status: "PUBLISHED",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "x", expectedOutput: "x", isHidden: false },
        { input: "y", expectedOutput: "y", isHidden: true },
      ],
    });

    const wholeLab = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Whole Lab Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-02-01T18:00:00.000Z"),
      questions: [{ problemId: problem.id, points: 30, order: 1 }],
    });

    const batchAAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Batch A Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-01-20T18:00:00.000Z"),
      batchIds: [world.batch.id],
      questions: [{ problemId: problem.id, points: 20, order: 1 }],
    });
    const batchBAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Batch B Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-01-10T18:00:00.000Z"),
      batchIds: [batchB.id],
      questions: [{ problemId: problem.id, points: 10, order: 1 }],
    });
    const pastAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Past Due Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-01-01T00:00:00.000Z"),
      dueAt: new Date("2026-02-01T18:00:00.000Z"),
      questions: [{ problemId: problem.id, points: 10, order: 1 }],
    });
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Assignment Hidden From Students",
      status: "DRAFT",
      batchIds: [world.batch.id],
      questions: [{ problemId: problem.id, points: 10, order: 1 }],
    });
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Archived Assignment Hidden From Students",
      status: "ARCHIVED",
      questions: [{ problemId: problem.id, points: 10, order: 1 }],
    });
    const otherLabAssignment = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-03-01T18:00:00.000Z"),
      questions: [{ problemId: otherProblem.id, points: 10, order: 1 }],
    });

    const resultA = await listStudentAssignments(studentA.user.id);
    expect(resultA.student.id).toBe(studentA.student.id);
    expect(resultA.enrollments).toHaveLength(1);
    expect(resultA.assignments.map((assignment) => assignment.id)).toEqual([
      pastAssignment.id,
      batchAAssignment.id,
      wholeLab.id,
    ]);
    expect(resultA.assignments[2]).toMatchObject({
      id: wholeLab.id,
      title: "Whole Lab Assignment",
      questionCount: 1,
      totalPoints: 30,
      isOpen: true,
      isPastDue: false,
      lab: { id: world.lab.id, code: "LAB-A" },
    });
    expect(resultA.assignments[0]).toMatchObject({
      id: pastAssignment.id,
      isOpen: false,
      isPastDue: true,
    });
    expect(
      resultA.assignments.some((assignment) => assignment.id === batchBAssignment.id),
    ).toBe(false);
    expect(
      resultA.assignments.some((assignment) => assignment.title.includes("Draft")),
    ).toBe(false);

    const resultB = await listStudentAssignments(studentB.user.id);
    expect(resultB.assignments.map((assignment) => assignment.id)).toEqual([
      pastAssignment.id,
      batchBAssignment.id,
      wholeLab.id,
    ]);

    const resultOther = await listStudentAssignments(otherLabStudent.user.id);
    expect(resultOther.assignments.map((assignment) => assignment.id)).toEqual([
      otherLabAssignment.id,
    ]);

    // Dropped enrollments grant no assignment access.
    const resultDropped = await listStudentAssignments(droppedStudent.user.id);
    expect(resultDropped.enrollments).toEqual([]);
    expect(resultDropped.assignments).toEqual([]);

    await expectAppError(listStudentAssignments(noProfileUser.user.id), {
      statusCode: 403,
      code: "STUDENT_PROFILE_MISSING",
    });
  });

  it("returns assignment detail without hidden tests or untargeted assignments", async () => {
    const world = await setupTeachingWorld();
    const student = await createStudentAccount({
      email: "student-detail@test.local",
      name: "Detail Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-0101",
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
      title: "Hidden Test Problem",
      status: "PUBLISHED",
      templates: [
        { language: "PYTHON", starterCode: "def solve():\n    pass\n" },
        { language: "CPP", starterCode: "int main() { return 0; }" },
      ],
      testCases: [
        {
          input: "visible-input\n",
          expectedOutput: "visible-output\n",
          explanation: "Visible sample.",
          isHidden: false,
          order: 1,
        },
        {
          input: "hidden-one\n",
          expectedOutput: "hidden-output-one\n",
          explanation: "Hidden test one.",
          isHidden: true,
          order: 2,
        },
        {
          input: "hidden-two\n",
          expectedOutput: "hidden-output-two\n",
          explanation: "Hidden test two.",
          isHidden: true,
          order: 3,
        },
      ],
    });
    const published = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Student Detail Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-02-01T18:00:00.000Z"),
      batchIds: [world.batch.id],
      questions: [{ problemId: problem.id, points: 25, order: 1 }],
    });
    const draft = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Detail Assignment",
      status: "DRAFT",
      batchIds: [world.batch.id],
    });
    const batchB = await prisma.batch.create({
      data: {
        code: "2026-CSE-B",
        name: "CSE Batch B",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    const untargeted = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Untargeted Assignment",
      status: "PUBLISHED",
      batchIds: [batchB.id],
    });
    const otherProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Detail Problem",
      status: "PUBLISHED",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "a", expectedOutput: "a", isHidden: false },
        { input: "b", expectedOutput: "b", isHidden: true },
      ],
    });
    const otherLab = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Detail Assignment",
      status: "PUBLISHED",
      questions: [{ problemId: otherProblem.id, points: 10, order: 1 }],
    });

    const detail = await getStudentAssignmentDetail(student.user.id, published.id);
    expect(detail).toMatchObject({
      id: published.id,
      title: "Student Detail Assignment",
      questionCount: 1,
      totalPoints: 25,
      isOpen: true,
      isPastDue: false,
    });
    expect(detail.questions).toHaveLength(1);
    const question = detail.questions[0]!;
    expect(question.order).toBe(1);
    expect(question.points).toBe(25);
    expect(question.problem).toMatchObject({
      id: problem.id,
      title: "Hidden Test Problem",
      difficulty: "EASY",
      timeLimitMs: 2000,
      memoryLimitKb: 262144,
      hiddenTestCount: 2,
    });
    expect(question.problem.templates.map((template) => template.language)).toEqual([
      "PYTHON",
      "CPP",
    ]);
    expect(question.problem.testCases).toHaveLength(1);
    expect(question.problem.testCases[0]).toMatchObject({
      input: "visible-input\n",
      expectedOutput: "visible-output\n",
      explanation: "Visible sample.",
      order: 1,
    });
    expect(question.problem.testCases[0]).not.toHaveProperty("isHidden");
    expect("hiddenTestCount" in question.problem).toBe(true);
    const serialized = JSON.stringify(detail);
    expect(serialized).not.toContain("hidden-one");
    expect(serialized).not.toContain("hidden-output-one");
    expect(serialized).not.toContain("hidden-two");
    expect(serialized).not.toContain("isHidden");

    for (const inaccessibleId of [
      draft.id,
      untargeted.id,
      otherLab.id,
      "00000000-0000-4000-8000-000000000000",
    ]) {
      await expectAppError(
        getStudentAssignmentDetail(student.user.id, inaccessibleId),
        { statusCode: 404, code: "NOT_FOUND" },
      );
    }

    // A dropped student cannot read even a whole-lab published assignment.
    const dropped = await createStudentAccount({
      email: "student-dropped-detail@test.local",
      name: "Dropped Detail Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-0102",
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: dropped.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
      status: "DROPPED",
    });
    await expectAppError(
      getStudentAssignmentDetail(dropped.user.id, published.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    await expectAppError(
      getStudentAssignmentDetail(world.teacher.user.id, published.id),
      { statusCode: 403, code: "STUDENT_PROFILE_MISSING" },
    );
  });
});
