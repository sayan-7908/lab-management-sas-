import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import { globalSearch } from "@/server/services/search";
import { createTestUser, resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";

const HIDDEN_INPUT = "SECRET_HIDDEN_TEST_INPUT_42";
const HIDDEN_OUTPUT = "SECRET_HIDDEN_EXPECTED_OUTPUT_42";

async function setupSearchWorld() {
  const world = await setupTeachingWorld();
  const ece = await prisma.department.create({
    data: { code: "ECE", name: "Quasar Electronics" },
  });
  await prisma.department.update({
    where: { id: world.department.id },
    data: { name: "Quasar Computer Science" },
  });
  await prisma.lab.update({
    where: { id: world.lab.id },
    data: { name: "Quasar Alpha Lab" },
  });
  await prisma.lab.update({
    where: { id: world.secondLab.id },
    data: { name: "Quasar Beta Lab" },
  });
  await prisma.user.update({
    where: { id: world.admin.user.id },
    data: { name: "Quasar Admin" },
  });
  await prisma.user.update({
    where: { id: world.teacher.user.id },
    data: { name: "Quasar Teacher One" },
  });
  await prisma.user.update({
    where: { id: world.secondTeacher.user.id },
    data: { name: "Quasar Teacher Two" },
  });
  await prisma.user.update({
    where: { id: world.teacherWithoutLab.user.id },
    data: { name: "Quasar Teacher Three" },
  });

  const createStudent = async (
    email: string,
    name: string,
    code: string,
    departmentId: string,
    labId: string | null,
    options: { batchId?: string; enrollmentStatus?: "ACTIVE" | "DROPPED" } = {},
  ) => {
    const batchId = options.batchId ?? world.batch.id;
    const student = await createStudentAccount({
      email,
      name,
      departmentId,
      semesterId: world.semester.id,
      batchId,
      studentCode: code,
    });
    if (labId) {
      await enrollStudentInLab({
        labId,
        studentId: student.student.id,
        batchId,
        academicSessionId: world.session.id,
        status: options.enrollmentStatus ?? "ACTIVE",
      });
    }
    return student;
  };

  const studentA = await createStudent(
    "search-student-a@test.local",
    "Quasar Student Alpha",
    "SR-1001",
    world.department.id,
    world.lab.id,
  );
  const studentB = await createStudent(
    "search-student-b@test.local",
    "Quasar Student Beta",
    "SR-1002",
    world.department.id,
    world.lab.id,
  );
  const studentC = await createStudent(
    "search-student-c@test.local",
    "Quasar Student Gamma",
    "SR-1003",
    ece.id,
    world.secondLab.id,
  );
  const studentDropped = await createStudent(
    "search-student-dropped@test.local",
    "Quasar Student Dropped",
    "SR-1004",
    world.department.id,
    world.lab.id,
    { enrollmentStatus: "DROPPED" },
  );
  const otherBatch = await prisma.batch.create({
    data: {
      code: "2026-CSE-B",
      name: "CSE Batch B (2026)",
      departmentId: world.department.id,
      admissionYear: 2026,
      entrySessionId: world.session.id,
    },
  });
  const studentOtherBatch = await createStudent(
    "search-student-other@test.local",
    "Quasar Student Other Batch",
    "SR-1005",
    world.department.id,
    world.lab.id,
    { batchId: otherBatch.id },
  );

  const publicProblem = await createProblemFixture({
    labId: null,
    createdById: world.admin.user.id,
    title: "Quasar Public Problem",
    slug: "quasar-public-problem",
    status: "PUBLISHED",
    visibility: "PUBLIC",
    difficulty: "EASY",
  });
  const draftPublicProblem = await createProblemFixture({
    labId: null,
    createdById: world.admin.user.id,
    title: "Quasar Draft Public Problem",
    slug: "quasar-draft-public-problem",
    status: "DRAFT",
    visibility: "PUBLIC",
    difficulty: "EASY",
  });
  const labAProblem = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Lab A Problem",
    slug: "quasar-lab-a-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "MEDIUM",
    testCases: [
      { input: "visible\n", expectedOutput: "out\n", isHidden: false },
      { input: HIDDEN_INPUT, expectedOutput: HIDDEN_OUTPUT, isHidden: true },
    ],
  });
  const labAUnattached = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Lab A Unattached",
    slug: "quasar-lab-a-unattached",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "HARD",
  });
  const wholeLabProblem = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Whole Lab Problem",
    slug: "quasar-whole-lab-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "EASY",
  });
  const labBProblem = await createProblemFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Quasar Lab B Problem",
    slug: "quasar-lab-b-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "EASY",
  });

  const assignmentA = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Alpha Assignment",
    status: "PUBLISHED",
    batchIds: [world.batch.id],
    questions: [{ problemId: labAProblem.id, points: 20, order: 1 }],
  });
  const assignmentWhole = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Whole Lab Assignment",
    status: "PUBLISHED",
    questions: [{ problemId: wholeLabProblem.id, points: 10, order: 1 }],
  });
  const assignmentDraft = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Draft Assignment",
    status: "DRAFT",
    questions: [{ problemId: labAUnattached.id, points: 10, order: 1 }],
  });
  const assignmentB = await createAssignmentFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Quasar Beta Assignment",
    status: "PUBLISHED",
    batchIds: [world.batch.id],
    questions: [{ problemId: labBProblem.id, points: 20, order: 1 }],
  });

  const now = new Date();
  const past = new Date(now.getTime() - 60_000);
  const baseAnnouncement = {
    body: "Quasar body text",
    createdById: world.admin.user.id,
    publishedAt: past,
  };
  const announcementAll = await prisma.announcement.create({
    data: { ...baseAnnouncement, title: "Quasar All Announcement", audience: "ALL" },
  });
  const announcementStudent = await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar Student Announcement",
      audience: "ROLE",
      role: "STUDENT",
    },
  });
  const announcementTeacher = await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar Teacher Announcement",
      audience: "ROLE",
      role: "TEACHER",
    },
  });
  const announcementCse = await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar CSE Announcement",
      audience: "DEPARTMENT",
      departmentId: world.department.id,
    },
  });
  const announcementEce = await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar ECE Announcement",
      audience: "DEPARTMENT",
      departmentId: ece.id,
    },
  });
  const announcementLabA = await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar Lab A Announcement",
      audience: "LAB",
      labId: world.lab.id,
    },
  });
  const announcementLabB = await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar Lab B Announcement",
      audience: "LAB",
      labId: world.secondLab.id,
    },
  });
  await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar Future Announcement",
      audience: "ALL",
      publishedAt: new Date(now.getTime() + 60_000),
    },
  });
  await prisma.announcement.create({
    data: {
      ...baseAnnouncement,
      title: "Quasar Expired Announcement",
      audience: "ALL",
      publishedAt: new Date(now.getTime() - 120_000),
      expiresAt: new Date(now.getTime() - 30_000),
    },
  });

  const studentWithoutProfile = await createTestUser({
    email: "search-no-profile@test.local",
    name: "No Profile Student",
    role: "STUDENT",
  });

  return {
    ...world,
    ece,
    studentA,
    studentB,
    studentC,
    studentDropped,
    studentOtherBatch,
    studentWithoutProfile,
    publicProblem,
    draftPublicProblem,
    labAProblem,
    labAUnattached,
    wholeLabProblem,
    labBProblem,
    assignmentA,
    assignmentWhole,
    assignmentDraft,
    assignmentB,
    announcementAll,
    announcementStudent,
    announcementTeacher,
    announcementCse,
    announcementEce,
    announcementLabA,
    announcementLabB,
  };
}

function group(result: Awaited<ReturnType<typeof globalSearch>>, key: string) {
  return result.groups.find((entry) => entry.key === key);
}

function idsFor(
  result: Awaited<ReturnType<typeof globalSearch>>,
  key: string,
): string[] {
  return group(result, key)?.items.map((item) => item.id) ?? [];
}

describe("Phase 6 global search scoping", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("returns all matching entity groups for super admins and never leaks hidden test cases", async () => {
    const world = await setupSearchWorld();
    const result = await globalSearch(
      world.admin.user.id,
      "SUPER_ADMIN",
      "Quasar",
      10,
    );
    expect(result.role).toBe("SUPER_ADMIN");
    expect(result.query).toBe("Quasar");
    expect(result.groups.map((entry) => entry.key)).toEqual([
      "students",
      "teachers",
      "departments",
      "labs",
      "assignments",
      "problems",
      "announcements",
    ]);
    expect(idsFor(result, "students")).toEqual(
      expect.arrayContaining([
        world.studentA.student.id,
        world.studentB.student.id,
        world.studentC.student.id,
        world.studentDropped.student.id,
        world.studentOtherBatch.student.id,
      ]),
    );
    expect(idsFor(result, "teachers")).toHaveLength(3);
    expect(idsFor(result, "departments").sort()).toEqual(
      [world.department.id, world.ece.id].sort(),
    );
    expect(idsFor(result, "labs").sort()).toEqual(
      [world.lab.id, world.secondLab.id].sort(),
    );
    expect(idsFor(result, "assignments").sort()).toEqual(
      [
        world.assignmentA.id,
        world.assignmentWhole.id,
        world.assignmentDraft.id,
        world.assignmentB.id,
      ].sort(),
    );
    expect(idsFor(result, "problems").sort()).toEqual(
      [
        world.publicProblem.id,
        world.draftPublicProblem.id,
        world.labAProblem.id,
        world.labAUnattached.id,
        world.wholeLabProblem.id,
        world.labBProblem.id,
      ].sort(),
    );
    expect(idsFor(result, "announcements").sort()).toEqual(
      [
        world.announcementAll.id,
        world.announcementStudent.id,
        world.announcementTeacher.id,
        world.announcementCse.id,
        world.announcementEce.id,
        world.announcementLabA.id,
        world.announcementLabB.id,
      ].sort(),
    );
    expect(result.total).toBe(
      result.groups.reduce((sum, entry) => sum + entry.items.length, 0),
    );
    const studentItem = group(result, "students")?.items.find(
      (item) => item.id === world.studentA.student.id,
    );
    expect(studentItem?.href).toBe(
      `/admin/students/${world.studentA.student.id}`,
    );
    expect(group(result, "announcements")?.items[0]?.href).toContain(
      "/admin/announcements?q=",
    );

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(HIDDEN_INPUT);
    expect(serialized).not.toContain(HIDDEN_OUTPUT);
    const hiddenSearch = await globalSearch(
      world.admin.user.id,
      "SUPER_ADMIN",
      "SECRET_HIDDEN",
      10,
    );
    expect(hiddenSearch).toMatchObject({ total: 0, groups: [] });

    const caseInsensitive = await globalSearch(
      world.admin.user.id,
      "SUPER_ADMIN",
      "qUaSaR",
      10,
    );
    expect(caseInsensitive.total).toBe(result.total);

    const limited = await globalSearch(
      world.admin.user.id,
      "SUPER_ADMIN",
      "Quasar",
      1,
    );
    expect(limited.groups).toHaveLength(7);
    expect(limited.groups.every((entry) => entry.items.length === 1)).toBe(true);
    expect(limited.total).toBe(7);
  });

  it("restricts teacher search to their active lab and permitted audiences", async () => {
    const world = await setupSearchWorld();
    const result = await globalSearch(
      world.teacher.user.id,
      "TEACHER",
      "Quasar",
      10,
    );
    expect(result.groups.map((entry) => entry.key)).toEqual([
      "students",
      "assignments",
      "problems",
      "announcements",
    ]);
    expect(idsFor(result, "students").sort()).toEqual(
      [
        world.studentA.student.id,
        world.studentB.student.id,
        world.studentOtherBatch.student.id,
      ].sort(),
    );
    expect(idsFor(result, "assignments").sort()).toEqual(
      [
        world.assignmentA.id,
        world.assignmentWhole.id,
        world.assignmentDraft.id,
      ].sort(),
    );
    expect(idsFor(result, "problems").sort()).toEqual(
      [
        world.labAProblem.id,
        world.labAUnattached.id,
        world.wholeLabProblem.id,
      ].sort(),
    );
    expect(idsFor(result, "announcements").sort()).toEqual(
      [
        world.announcementAll.id,
        world.announcementTeacher.id,
        world.announcementCse.id,
        world.announcementLabA.id,
      ].sort(),
    );
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(HIDDEN_INPUT);
    expect(serialized).not.toContain(world.studentC.student.id);
    expect(serialized).not.toContain(world.assignmentB.id);
    expect(serialized).not.toContain(world.labBProblem.id);
    expect(serialized).not.toContain(world.announcementEce.id);
    expect(serialized).not.toContain(world.announcementLabB.id);
    expect(serialized).not.toContain(world.announcementStudent.id);
    expect(serialized).not.toContain(world.studentDropped.student.id);
    const studentItem = group(result, "students")?.items.find(
      (item) => item.id === world.studentA.student.id,
    );
    expect(studentItem?.href).toBe(
      `/teacher/students/${world.studentA.student.id}`,
    );
    expect(group(result, "assignments")?.items[0]?.href).toMatch(
      /^\/teacher\/assignments\//,
    );
    expect(group(result, "problems")?.items[0]?.href).toMatch(
      /^\/teacher\/problems\//,
    );
    expect(
      group(result, "announcements")?.items.every(
        (item) => item.href === "/notifications",
      ),
    ).toBe(true);

    const hidden = await globalSearch(
      world.teacher.user.id,
      "TEACHER",
      "SECRET_HIDDEN",
      10,
    );
    expect(hidden.total).toBe(0);

    await expectAppError(
      globalSearch(world.teacherWithoutLab.user.id, "TEACHER", "Quasar", 10),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );
  });

  it("restricts student search to targeted assignments, visible problems, enrolled labs, and allowed announcements", async () => {
    const world = await setupSearchWorld();
    const result = await globalSearch(
      world.studentA.user.id,
      "STUDENT",
      "Quasar",
      10,
    );
    expect(result.groups.map((entry) => entry.key)).toEqual([
      "assignments",
      "problems",
      "labs",
      "announcements",
    ]);
    expect(idsFor(result, "assignments").sort()).toEqual(
      [world.assignmentA.id, world.assignmentWhole.id].sort(),
    );
    expect(idsFor(result, "problems").sort()).toEqual(
      [
        world.publicProblem.id,
        world.labAProblem.id,
        world.wholeLabProblem.id,
      ].sort(),
    );
    expect(idsFor(result, "labs")).toEqual([world.lab.id]);
    expect(idsFor(result, "announcements").sort()).toEqual(
      [
        world.announcementAll.id,
        world.announcementStudent.id,
        world.announcementCse.id,
        world.announcementLabA.id,
      ].sort(),
    );
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(HIDDEN_INPUT);
    expect(serialized).not.toContain(world.labAUnattached.id);
    expect(serialized).not.toContain(world.draftPublicProblem.id);
    expect(serialized).not.toContain(world.labBProblem.id);
    expect(serialized).not.toContain(world.assignmentB.id);
    expect(serialized).not.toContain(world.assignmentDraft.id);
    expect(serialized).not.toContain(world.announcementEce.id);
    expect(serialized).not.toContain(world.announcementTeacher.id);
    expect(serialized).not.toContain(world.announcementLabB.id);
    expect(
      group(result, "assignments")?.items.every((item) =>
        item.href.startsWith("/student/assignments/"),
      ),
    ).toBe(true);
    expect(
      group(result, "problems")?.items.every((item) =>
        item.href.startsWith("/student/problems/"),
      ),
    ).toBe(true);
    expect(group(result, "labs")?.items[0]?.href).toBe("/student/labs");
    expect(
      group(result, "announcements")?.items.every(
        (item) => item.href === "/notifications",
      ),
    ).toBe(true);

    const hidden = await globalSearch(
      world.studentA.user.id,
      "STUDENT",
      "SECRET_HIDDEN",
      10,
    );
    expect(hidden.total).toBe(0);
  });

  it("applies student batch targeting, dropped enrollments, and other-lab boundaries", async () => {
    const world = await setupSearchWorld();

    const otherBatchResult = await globalSearch(
      world.studentOtherBatch.user.id,
      "STUDENT",
      "Quasar",
      10,
    );
    expect(idsFor(otherBatchResult, "assignments")).toEqual([
      world.assignmentWhole.id,
    ]);
    expect(idsFor(otherBatchResult, "problems").sort()).toEqual(
      [world.publicProblem.id, world.wholeLabProblem.id].sort(),
    );
    expect(idsFor(otherBatchResult, "labs")).toEqual([world.lab.id]);

    const droppedResult = await globalSearch(
      world.studentDropped.user.id,
      "STUDENT",
      "Quasar",
      10,
    );
    expect(droppedResult.groups.map((entry) => entry.key)).toEqual([
      "problems",
      "announcements",
    ]);
    expect(idsFor(droppedResult, "problems")).toEqual([world.publicProblem.id]);
    expect(idsFor(droppedResult, "announcements").sort()).toEqual(
      [
        world.announcementAll.id,
        world.announcementStudent.id,
        world.announcementCse.id,
      ].sort(),
    );

    const studentCResult = await globalSearch(
      world.studentC.user.id,
      "STUDENT",
      "Quasar",
      10,
    );
    expect(idsFor(studentCResult, "assignments")).toEqual([
      world.assignmentB.id,
    ]);
    expect(idsFor(studentCResult, "problems").sort()).toEqual(
      [world.publicProblem.id, world.labBProblem.id].sort(),
    );
    expect(idsFor(studentCResult, "labs")).toEqual([world.secondLab.id]);
    expect(idsFor(studentCResult, "announcements").sort()).toEqual(
      [
        world.announcementAll.id,
        world.announcementStudent.id,
        world.announcementEce.id,
        world.announcementLabB.id,
      ].sort(),
    );
    const serialized = JSON.stringify(studentCResult);
    expect(serialized).not.toContain(world.announcementCse.id);
    expect(serialized).not.toContain(world.announcementLabA.id);
    expect(serialized).not.toContain(world.labAProblem.id);

    await expectAppError(
      globalSearch(
        world.studentWithoutProfile.user.id,
        "STUDENT",
        "Quasar",
        10,
      ),
      { statusCode: 403, code: "STUDENT_PROFILE_MISSING" },
    );
  });
});
