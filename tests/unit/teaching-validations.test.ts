import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  adminAssignmentCreateSchema,
  assignmentCreateSchema,
  assignmentListQuerySchema,
  assignmentQuestionAddSchema,
  assignmentQuestionReorderSchema,
  assignmentQuestionUpdateSchema,
  assignmentUnpublishSchema,
  assignmentUpdateSchema,
  problemCreateSchema,
  problemListQuerySchema,
  problemStatusActionSchema,
  problemTemplatesSchema,
  problemUpdateSchema,
  teacherAssignmentCreateSchema,
  teacherProblemCreateSchema,
  teacherRosterQuerySchema,
  testCaseCreateSchema,
  testCaseReorderSchema,
  testCaseUpdateSchema,
} from "@/lib/validations/teaching";

const futureStart = "2027-01-01T09:00:00.000Z";
const futureDue = "2027-01-15T18:00:00.000Z";

describe("problem validation", () => {
  it("applies safe defaults and trims optional text", () => {
    const parsed = problemCreateSchema.parse({
      title: "  Sum of Digits ",
      description: "  Add the digits of an integer. ",
      inputFormat: "   ",
      difficulty: "EASY",
      labId: randomUUID(),
      timeLimitMs: "1500",
      memoryLimitKb: "65536",
      templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass" }],
      testCases: [
        {
          input: "123",
          expectedOutput: "6",
          explanation: " ",
        },
      ],
    });

    expect(parsed).toMatchObject({
      title: "Sum of Digits",
      description: "Add the digits of an integer.",
      inputFormat: null,
      difficulty: "EASY",
      visibility: "LAB",
      timeLimitMs: 1500,
      memoryLimitKb: 65536,
    });
    expect(parsed.testCases[0]).toEqual({
      input: "123",
      expectedOutput: "6",
      explanation: null,
      isHidden: true,
    });
  });

  it("enforces problem limits and starter templates", () => {
    const base = {
      title: "Valid Title",
      description: "A valid description.",
      difficulty: "MEDIUM",
    };
    expect(
      problemCreateSchema.safeParse({ ...base, timeLimitMs: 99 }).success,
    ).toBe(false);
    expect(
      problemCreateSchema.safeParse({ ...base, timeLimitMs: 30_001 }).success,
    ).toBe(false);
    expect(
      problemCreateSchema.safeParse({ ...base, memoryLimitKb: 1023 }).success,
    ).toBe(false);
    expect(
      problemCreateSchema.safeParse({ ...base, memoryLimitKb: 1_048_577 })
        .success,
    ).toBe(false);
    expect(
      problemCreateSchema.safeParse({ ...base, visibility: "PUBLIC" }).success,
    ).toBe(true);

    expect(
      problemTemplatesSchema.safeParse([
        { language: "PYTHON", starterCode: "print(1)" },
        { language: "PYTHON", starterCode: "print(2)" },
      ]).success,
    ).toBe(false);
    expect(
      problemTemplatesSchema.safeParse([
        { language: "PYTHON", starterCode: "   " },
      ]).success,
    ).toBe(false);
    expect(
      problemCreateSchema.safeParse({ ...base, difficulty: "INSANE" }).success,
    ).toBe(false);
  });

  it("scopes teacher problem creation to the active lab rules", () => {
    const parsed = teacherProblemCreateSchema.parse({
      title: "Teacher Problem",
      description: "Description text.",
      difficulty: "HARD",
      labId: randomUUID(),
      visibility: "PUBLIC",
    });
    expect(parsed).not.toHaveProperty("labId");
    expect(parsed).not.toHaveProperty("visibility");
  });

  it("requires at least one update field and supports clearing optional text", () => {
    expect(problemUpdateSchema.safeParse({}).success).toBe(false);
    expect(problemUpdateSchema.safeParse({ overrideReason: "Only reason" }).success).toBe(
      false,
    );
    expect(problemUpdateSchema.parse({ title: "Renamed" })).toEqual({
      title: "Renamed",
    });
    expect(
      problemUpdateSchema.parse({ constraints: "   ", inputFormat: null }),
    ).toEqual({
      constraints: null,
      inputFormat: null,
    });
    expect(
      problemUpdateSchema.safeParse({ overrideReason: "tiny" }).success,
    ).toBe(false);
  });

  it("validates status actions, test cases, and problem queries", () => {
    expect(
      problemStatusActionSchema.parse({ status: "PUBLISHED" }),
    ).toEqual({ status: "PUBLISHED" });
    expect(
      problemStatusActionSchema.safeParse({
        status: "ARCHIVED",
        overrideReason: "abc",
      }).success,
    ).toBe(false);
    expect(
      problemStatusActionSchema.safeParse({ status: "DELETED" }).success,
    ).toBe(false);

    expect(testCaseCreateSchema.parse({ input: "1", expectedOutput: "1" })).toEqual({
      input: "1",
      expectedOutput: "1",
      explanation: null,
      isHidden: true,
    });
    expect(
      testCaseUpdateSchema.safeParse({ isHidden: false }).success,
    ).toBe(true);
    expect(testCaseUpdateSchema.safeParse({}).success).toBe(false);
    expect(testCaseReorderSchema.safeParse({ testCaseIds: [] }).success).toBe(
      false,
    );
    expect(testCaseReorderSchema.safeParse({ testCaseIds: ["bad-id"] }).success).toBe(
      false,
    );

    expect(
      problemListQuerySchema.parse({
        page: "2",
        pageSize: "10",
        difficulty: "EASY",
        status: "DRAFT",
      }),
    ).toMatchObject({ page: 2, pageSize: 10, difficulty: "EASY", status: "DRAFT" });
    expect(problemListQuerySchema.safeParse({ pageSize: 500 }).success).toBe(false);
  });
});

describe("assignment validation", () => {
  it("validates assignment windows, penalties, and batch targeting", () => {
    const parsed = assignmentCreateSchema.parse({
      title: "Week 1 Lab",
      description: "Basic loops practice.",
      startAt: futureStart,
      dueAt: futureDue,
      allowLateSubmission: true,
      latePenaltyPercent: "10",
      batchIds: [randomUUID()],
    });
    expect(parsed).toMatchObject({
      title: "Week 1 Lab",
      instructions: null,
      allowLateSubmission: true,
      latePenaltyPercent: 10,
    });
    expect(parsed.courseId).toBeUndefined();
    expect(parsed.batchIds).toHaveLength(1);

    expect(
      assignmentCreateSchema.safeParse({
        title: "Bad Window",
        description: "Deadline before start.",
        startAt: futureDue,
        dueAt: futureStart,
      }).success,
    ).toBe(false);
    expect(
      assignmentCreateSchema.safeParse({
        title: "Bad Penalty",
        description: "Penalty too high.",
        startAt: futureStart,
        dueAt: futureDue,
        latePenaltyPercent: 101,
      }).success,
    ).toBe(false);

    const duplicateBatch = randomUUID();
    expect(
      assignmentCreateSchema.safeParse({
        title: "Duplicate Batches",
        description: "Same batch twice.",
        startAt: futureStart,
        dueAt: futureDue,
        batchIds: [duplicateBatch, duplicateBatch],
      }).success,
    ).toBe(false);
  });

  it("strips client lab ownership for teacher assignment creation", () => {
    const labId = randomUUID();
    const teacherParse = teacherAssignmentCreateSchema.parse({
      title: "Teacher Assignment",
      description: "Created by teacher.",
      startAt: futureStart,
      dueAt: futureDue,
      labId,
    });
    expect(teacherParse).not.toHaveProperty("labId");

    expect(
      adminAssignmentCreateSchema.safeParse({
        title: "Admin Assignment",
        description: "Created by admin.",
        startAt: futureStart,
        dueAt: futureDue,
      }).success,
    ).toBe(false);
    expect(
      adminAssignmentCreateSchema.parse({
        title: "Admin Assignment",
        description: "Created by admin.",
        startAt: futureStart,
        dueAt: futureDue,
        labId,
      }).labId,
    ).toBe(labId);
  });

  it("validates updates, questions, and actions", () => {
    expect(assignmentUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      assignmentUpdateSchema.safeParse({ overrideReason: "some reason" }).success,
    ).toBe(false);
    expect(
      assignmentUpdateSchema.parse({ instructions: "  New instructions " }),
    ).toEqual({ instructions: "New instructions" });
    expect(
      assignmentUpdateSchema.safeParse({
        startAt: "2027-01-10T00:00:00.000Z",
        dueAt: "2027-01-01T00:00:00.000Z",
      }).success,
    ).toBe(false);

    const problemId = randomUUID();
    expect(
      assignmentQuestionAddSchema.parse({ problemId, points: "20" }),
    ).toEqual({ problemId, points: 20 });
    expect(
      assignmentQuestionAddSchema.safeParse({ problemId, points: 0 }).success,
    ).toBe(false);
    expect(
      assignmentQuestionUpdateSchema.safeParse({}).success,
    ).toBe(false);
    expect(
      assignmentQuestionUpdateSchema.parse({ order: "2" }),
    ).toEqual({ order: 2 });
    expect(
      assignmentQuestionReorderSchema.safeParse({ questionIds: [] }).success,
    ).toBe(false);

    expect(assignmentUnpublishSchema.safeParse({}).success).toBe(false);
    expect(
      assignmentUnpublishSchema.parse({ overrideReason: "  Needs changes " }),
    ).toEqual({ overrideReason: "Needs changes" });

    expect(
      assignmentListQuerySchema.parse({ page: "1", status: "PUBLISHED" }),
    ).toMatchObject({ page: 1, pageSize: 20, status: "PUBLISHED" });
    expect(
      teacherRosterQuerySchema.parse({ status: "ACTIVE", page: "3" }),
    ).toMatchObject({ page: 3, pageSize: 20, status: "ACTIVE" });
    expect(
      teacherRosterQuerySchema.safeParse({ status: "PENDING" }).success,
    ).toBe(false);
  });
});
