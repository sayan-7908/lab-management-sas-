import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  getAdminAssignmentFilterOptions,
  getAdminAssignmentFormOptions,
  getAdminProblemFormOptions,
  getTeacherAssignmentFormOptions,
  getTeacherLabOverview,
  getTeacherLabStudentDetail,
  getTeacherRosterFilterOptions,
  getTeacherSubmissionsOverview,
  getTeacherWorkspaceOverview,
  listTeacherLabRoster,
} from "@/server/services/teaching/workspace";
import { resetDatabase } from "../helpers/db";
import {
  addBatchToLab,
  createAssignmentFixture,
  createLabCourse,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";

describe("teacher workspace services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("derives dashboard, lab, roster, and submission data from live scoped records", async () => {
    const world = await setupTeachingWorld();
    const batchA = world.batch;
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
    const courseActive = await createLabCourse({
      code: "CS101",
      name: "Programming Fundamentals",
      departmentId: world.department.id,
      semesterId: world.semester.id,
    });
    await prisma.course.create({
      data: {
        code: "CS999",
        name: "Retired Course",
        departmentId: world.department.id,
        isActive: false,
      },
    });

    await prisma.labSchedule.createMany({
      data: [
        {
          labId: world.lab.id,
          batchId: batchA.id,
          courseId: courseActive.id,
          academicSessionId: world.session.id,
          dayOfWeek: 1,
          startTime: "09:00",
          endTime: "11:00",
          room: "A-101",
          isActive: true,
        },
        {
          labId: world.lab.id,
          batchId: batchB.id,
          courseId: courseActive.id,
          academicSessionId: world.session.id,
          dayOfWeek: 3,
          startTime: "10:00",
          endTime: "12:00",
          room: "A-101",
          isActive: true,
        },
        {
          labId: world.lab.id,
          academicSessionId: world.session.id,
          dayOfWeek: 5,
          startTime: "14:00",
          endTime: "16:00",
          isActive: false,
        },
      ],
    });

    const s1 = await createStudentAccount({
      email: "s1@test.local",
      name: "Student One",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchA.id,
      studentCode: "STU-0001",
      rollNumber: "26CS001",
    });
    const s2 = await createStudentAccount({
      email: "s2@test.local",
      name: "Student Two",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchA.id,
      studentCode: "STU-0002",
      rollNumber: "26CS002",
    });
    const s3 = await createStudentAccount({
      email: "s3@test.local",
      name: "Student Dropped",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchA.id,
      studentCode: "STU-0003",
    });
    const s4 = await createStudentAccount({
      email: "s4@test.local",
      name: "Student Completed",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchA.id,
      studentCode: "STU-0004",
    });
    const s5 = await createStudentAccount({
      email: "s5@test.local",
      name: "Student Batch B",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchB.id,
      studentCode: "STU-0005",
    });
    const s6 = await createStudentAccount({
      email: "s6@test.local",
      name: "Other Lab Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: batchA.id,
      studentCode: "STU-0006",
    });

    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: s1.student.id,
      batchId: batchA.id,
      academicSessionId: world.session.id,
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: s2.student.id,
      batchId: batchA.id,
      academicSessionId: world.session.id,
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: s3.student.id,
      batchId: batchA.id,
      academicSessionId: world.session.id,
      status: "DROPPED",
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: s4.student.id,
      batchId: batchA.id,
      academicSessionId: world.session.id,
      status: "COMPLETED",
    });
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: s5.student.id,
      batchId: batchB.id,
      academicSessionId: world.session.id,
    });
    await enrollStudentInLab({
      labId: world.secondLab.id,
      studentId: s6.student.id,
      batchId: batchA.id,
      academicSessionId: world.session.id,
    });
    // s1 also has an enrollment in the second lab to verify scoping.
    await enrollStudentInLab({
      labId: world.secondLab.id,
      studentId: s1.student.id,
      batchId: batchA.id,
      academicSessionId: world.session.id,
    });

    const readyProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Ready Workspace Problem",
      status: "PUBLISHED",
      templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass\n" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });
    const draftProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Workspace Problem",
      status: "DRAFT",
    });
    await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Archived Workspace Problem",
      status: "ARCHIVED",
    });
    const otherLabProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Workspace Problem",
      status: "PUBLISHED",
    });

    const futureWhole = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Future Whole Lab",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-02-01T18:00:00.000Z"),
      questions: [{ problemId: readyProblem.id, points: 10, order: 1 }],
    });
    const futureBatchA = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Future Batch A",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-01-20T18:00:00.000Z"),
      batchIds: [batchA.id],
      courseId: courseActive.id,
      questions: [{ problemId: readyProblem.id, points: 20, order: 1 }],
    });
    const pastWhole = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Past Whole Lab",
      status: "PUBLISHED",
      startAt: new Date("2026-01-01T00:00:00.000Z"),
      dueAt: new Date("2026-02-01T18:00:00.000Z"),
      questions: [{ problemId: readyProblem.id, points: 5, order: 1 }],
    });
    const draftOne = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft One",
      status: "DRAFT",
      batchIds: [batchA.id],
    });
    const draftTwo = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Two",
      status: "DRAFT",
    });
    const archivedOne = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Archived One",
      status: "ARCHIVED",
    });
    const archivedTwo = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Archived Two",
      status: "ARCHIVED",
    });
    const otherLabAssignment = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Published",
      status: "PUBLISHED",
      questions: [{ problemId: otherLabProblem.id, points: 10, order: 1 }],
    });

    const overview = await getTeacherWorkspaceOverview(world.teacher.user.id);
    expect(overview.profile).toMatchObject({ teacherId: "TCH-0001" });
    expect(overview.assignment?.lab.id).toBe(world.lab.id);
    expect(overview.labId).toBe(world.lab.id);
    expect(overview.counts).toEqual({
      activeStudents: 3,
      totalEnrollments: 5,
      labBatches: 2,
      scheduleSlots: 2,
      draftAssignments: 2,
      publishedAssignments: 3,
      archivedAssignments: 2,
      activeAssignments: 2,
      problemBank: 3,
      draftProblems: 1,
      publishedProblems: 1,
    });
    expect(overview.upcomingDeadlines.map((entry) => entry.id)).toEqual([
      futureBatchA.id,
      futureWhole.id,
    ]);
    expect(overview.upcomingDeadlines[0]).toMatchObject({
      questionCount: 1,
      totalPoints: 20,
      batchCount: 1,
    });
    expect(overview.recentAssignments).toHaveLength(5);
    const scopedAssignmentIds = new Set([
      futureWhole.id,
      futureBatchA.id,
      pastWhole.id,
      draftOne.id,
      draftTwo.id,
      archivedOne.id,
      archivedTwo.id,
    ]);
    expect(
      overview.recentAssignments.every((entry) =>
        scopedAssignmentIds.has(entry.id),
      ),
    ).toBe(true);
    expect(overview.recentProblems).toHaveLength(3);
    expect(
      overview.recentProblems.some((entry) => entry.id === otherLabProblem.id),
    ).toBe(false);
    expect(overview.submissions).toEqual({
      available: true,
      pendingEvaluation: 0,
      completionRate: 0,
      averagePerformance: null,
      note: expect.stringContaining("Live metrics"),
    });

    // No active lab returns safe empty state without throwing.
    const noLab = await getTeacherWorkspaceOverview(world.teacherWithoutLab.user.id);
    expect(noLab).toMatchObject({
      labId: null,
      counts: {
        activeStudents: 0,
        totalEnrollments: 0,
        labBatches: 0,
        scheduleSlots: 0,
        draftAssignments: 0,
        publishedAssignments: 0,
        archivedAssignments: 0,
        activeAssignments: 0,
        problemBank: 0,
        draftProblems: 0,
        publishedProblems: 0,
      },
      upcomingDeadlines: [],
      recentAssignments: [],
      recentProblems: [],
      submissions: {
        available: false,
        pendingEvaluation: 0,
        completionRate: 0,
        averagePerformance: null,
        note: expect.stringContaining("No active lab"),
      },
    });
    expect(noLab.assignment).toBeNull();
    expect(noLab.profile).toMatchObject({ teacherId: "TCH-0003" });

    const studentOverview = await getTeacherWorkspaceOverview(s1.user.id);
    expect(studentOverview.profile).toBeNull();
    expect(studentOverview.assignment).toBeNull();
    expect(studentOverview.labId).toBeNull();

    // Lab overview returns scoped schedules, batches, and enrollment counts.
    const labOverview = await getTeacherLabOverview(world.teacher.user.id);
    expect(labOverview).not.toBeNull();
    expect(labOverview?.scope.lab.id).toBe(world.lab.id);
    expect(labOverview?.teacherAssignment?.teacher.teacherId).toBe("TCH-0001");
    expect(labOverview?.teacherAssignment?.assignedBy.id).toBe(world.admin.user.id);
    expect(labOverview?.batches.map((entry) => entry.batch.code)).toEqual(
      expect.arrayContaining(["2026-CSE-A", "2026-CSE-B"]),
    );
    expect(labOverview?.schedules.map((entry) => entry.dayOfWeek)).toEqual([
      1, 3, 5,
    ]);
    expect(labOverview?.enrollmentCounts).toEqual({
      ACTIVE: 3,
      DROPPED: 1,
      COMPLETED: 1,
    });
    expect(await getTeacherLabOverview(world.teacherWithoutLab.user.id)).toBeNull();

    // Roster is scoped and filterable.
    const rosterAll = await listTeacherLabRoster(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(rosterAll.meta.total).toBe(5);
    expect(
      rosterAll.items.every((entry) =>
        [s1.student.id, s2.student.id, s3.student.id, s4.student.id, s5.student.id].includes(
          entry.student.id,
        ),
      ),
    ).toBe(true);

    const rosterActive = await listTeacherLabRoster(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      status: "ACTIVE",
    });
    expect(rosterActive.meta.total).toBe(3);
    expect(rosterActive.items.map((entry) => entry.student.id)).toEqual(
      expect.arrayContaining([s1.student.id, s2.student.id, s5.student.id]),
    );

    const rosterBatchA = await listTeacherLabRoster(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      batchId: batchA.id,
    });
    expect(rosterBatchA.meta.total).toBe(4);

    const rosterSearch = await listTeacherLabRoster(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      q: "Student One",
    });
    expect(rosterSearch.meta.total).toBe(1);
    expect(rosterSearch.items[0]?.student.user.name).toBe("Student One");

    const rosterByRoll = await listTeacherLabRoster(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      q: "26cs002",
    });
    expect(rosterByRoll.meta.total).toBe(1);
    expect(rosterByRoll.items[0]?.student.id).toBe(s2.student.id);

    const rosterPaged = await listTeacherLabRoster(world.teacher.user.id, {
      page: 1,
      pageSize: 2,
    });
    expect(rosterPaged.items).toHaveLength(2);
    expect(rosterPaged.meta).toMatchObject({
      page: 1,
      pageSize: 2,
      total: 5,
      totalPages: 3,
    });

    // Student detail only exposes this lab's enrollment and targeted assignments.
    const studentOneDetail = await getTeacherLabStudentDetail(
      world.teacher.user.id,
      s1.student.id,
    );
    expect(studentOneDetail.student.id).toBe(s1.student.id);
    expect(studentOneDetail.enrollments).toHaveLength(1);
    expect(studentOneDetail.enrollments[0]?.batch.id).toBe(batchA.id);
    expect(
      studentOneDetail.targetedAssignments.map((entry) => entry.id),
    ).toEqual([pastWhole.id, futureBatchA.id, futureWhole.id]);
    expect(studentOneDetail.targetedAssignments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: futureBatchA.id,
          targetedWholeLab: false,
          eligibleNow: true,
          totalPoints: 20,
        }),
        expect.objectContaining({
          id: futureWhole.id,
          targetedWholeLab: true,
          eligibleNow: true,
          totalPoints: 10,
        }),
      ]),
    );
    expect(
      studentOneDetail.targetedAssignments.every(
        (entry) => entry.id !== otherLabAssignment.id,
      ),
    ).toBe(true);

    // The same student viewed by the other lab only sees their other-lab enrollment.
    const otherLabStudentOneDetail = await getTeacherLabStudentDetail(
      world.secondTeacher.user.id,
      s1.student.id,
    );
    expect(otherLabStudentOneDetail.enrollments).toHaveLength(1);
    expect(otherLabStudentOneDetail.enrollments[0]?.batch.id).toBe(batchA.id);
    expect(otherLabStudentOneDetail.targetedAssignments.map((entry) => entry.id)).toEqual([
      otherLabAssignment.id,
    ]);

    const droppedDetail = await getTeacherLabStudentDetail(
      world.teacher.user.id,
      s3.student.id,
    );
    expect(droppedDetail.enrollments[0]?.status).toBe("DROPPED");
    expect(droppedDetail.targetedAssignments).toHaveLength(3);
    expect(
      droppedDetail.targetedAssignments.every((entry) => entry.eligibleNow === false),
    ).toBe(true);

    await expectAppError(
      getTeacherLabStudentDetail(world.teacher.user.id, s6.student.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getTeacherLabStudentDetail(
        world.teacher.user.id,
        "00000000-0000-4000-8000-000000000000",
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const filterOptions = await getTeacherRosterFilterOptions(
      world.teacher.user.id,
    );
    expect(filterOptions.lab.id).toBe(world.lab.id);
    expect(filterOptions.batches.map((batch) => batch.code)).toEqual([
      "2026-CSE-A",
      "2026-CSE-B",
    ]);

    // Submissions overview shows live assignment/roster data but no fabricated grades.
    const submissions = await getTeacherSubmissionsOverview(
      world.teacher.user.id,
    );
    expect(submissions.lab.id).toBe(world.lab.id);
    expect(submissions.submissionsAvailable).toBe(true);
    expect(submissions.gradesAvailable).toBe(true);
    expect(submissions.assignments).toHaveLength(7);
    const futureBatchASummary = submissions.assignments.find(
      (entry) => entry.id === futureBatchA.id,
    );
    expect(futureBatchASummary).toMatchObject({
      questionCount: 1,
      totalPoints: 20,
      batchCount: 1,
      targetedStudents: 2,
      submissionCount: 0,
      acceptedSubmissionCount: 0,
      gradedStudents: 0,
      pendingReview: 0,
    });
    const futureWholeSummary = submissions.assignments.find(
      (entry) => entry.id === futureWhole.id,
    );
    expect(futureWholeSummary).toMatchObject({
      batchCount: 0,
      targetedStudents: 3,
      submissionCount: 0,
      acceptedSubmissionCount: 0,
    });
    expect(
      submissions.assignments.some((entry) => entry.id === otherLabAssignment.id),
    ).toBe(false);

    // No-active-lab roster, detail, submissions, and option helpers fail explicitly.
    const noLabOperations: Array<() => Promise<unknown>> = [
      () =>
        listTeacherLabRoster(world.teacherWithoutLab.user.id, {
          page: 1,
          pageSize: 20,
        }),
      () =>
        getTeacherLabStudentDetail(
          world.teacherWithoutLab.user.id,
          s1.student.id,
        ),
      () => getTeacherRosterFilterOptions(world.teacherWithoutLab.user.id),
      () => getTeacherSubmissionsOverview(world.teacherWithoutLab.user.id),
      () => getTeacherAssignmentFormOptions(world.teacherWithoutLab.user.id),
    ];
    for (const operation of noLabOperations) {
      await expectAppError(operation(), {
        statusCode: 403,
        code: "NO_ACTIVE_LAB",
      });
    }

    // Teacher assignment form options are scoped and exclude archived problems.
    const teacherOptions = await getTeacherAssignmentFormOptions(
      world.teacher.user.id,
    );
    expect(teacherOptions.lab.id).toBe(world.lab.id);
    expect(teacherOptions.batches.map((batch) => batch.code)).toEqual([
      "2026-CSE-A",
      "2026-CSE-B",
    ]);
    expect(teacherOptions.courses.map((course) => course.code)).toEqual(["CS101"]);
    expect(teacherOptions.problems.map((problem) => problem.id).sort()).toEqual(
      [draftProblem.id, readyProblem.id].sort(),
    );
    const readyOption = teacherOptions.problems.find(
      (problem) => problem.id === readyProblem.id,
    );
    expect(readyOption).toMatchObject({
      templateCount: 1,
      visibleTestCount: 1,
      hiddenTestCount: 1,
    });
    expect(
      teacherOptions.problems.some((problem) => problem.id === otherLabProblem.id),
    ).toBe(false);

    // Admin options span labs and can load problems for a selected lab.
    const adminFilterOptions = await getAdminAssignmentFilterOptions();
    expect(adminFilterOptions.labs.map((lab) => lab.code).sort()).toEqual([
      "LAB-A",
      "LAB-B",
    ]);
    const labAOption = adminFilterOptions.labs.find((lab) => lab.code === "LAB-A")!;
    expect(labAOption.batches.map((batch) => batch.code)).toEqual([
      "2026-CSE-A",
      "2026-CSE-B",
    ]);
    expect(
      adminFilterOptions.labs.find((lab) => lab.code === "LAB-B")?.batches,
    ).toEqual([]);
    expect(adminFilterOptions.courses.map((course) => course.code)).toEqual(["CS101"]);

    const adminFormWithoutLab = await getAdminAssignmentFormOptions();
    expect(adminFormWithoutLab.problems).toEqual([]);
    const adminFormForLab = await getAdminAssignmentFormOptions(world.lab.id);
    expect(adminFormForLab.problems.map((problem) => problem.id).sort()).toEqual(
      [draftProblem.id, readyProblem.id].sort(),
    );

    const adminProblemOptions = await getAdminProblemFormOptions();
    expect(adminProblemOptions.labs.map((lab) => lab.code).sort()).toEqual([
      "LAB-A",
      "LAB-B",
    ]);

    // Draft assignments are visible to the teacher's recent list but never leaked to students.
    expect([draftOne.id, draftTwo.id, archivedOne.id, archivedTwo.id]).toContain(
      overview.recentAssignments[0]?.id ?? "",
    );
  });
});
