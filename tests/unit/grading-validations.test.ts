import { describe, expect, it } from "vitest";
import {
  adminGradeListQuerySchema,
  gradeFeedbackUpdateSchema,
  gradeFinalizeSchema,
  gradebookQuerySchema,
  marksAdjustmentSchema,
  teacherExportQuerySchema,
  teacherSubmissionListQuerySchema,
} from "@/lib/validations/grading";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

describe("phase 5 grading validation schemas", () => {
  it("applies defaults and parses submission list filters", () => {
    const parsed = teacherSubmissionListQuerySchema.parse({
      page: "2",
      pageSize: "50",
      status: "ACCEPTED",
      kind: "runs",
      sort: "student",
      order: "asc",
    });
    expect(parsed).toMatchObject({
      page: 2,
      pageSize: 50,
      status: "ACCEPTED",
      kind: "runs",
      sort: "student",
      order: "asc",
    });
    expect(teacherSubmissionListQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 20,
      kind: "submissions",
      sort: "submittedAt",
      order: "desc",
    });
  });

  it("rejects inverted date ranges and malformed IDs", () => {
    expect(
      teacherSubmissionListQuerySchema.safeParse({
        from: "2026-12-22",
        to: "2026-12-20",
      }).success,
    ).toBe(false);
    expect(
      teacherSubmissionListQuerySchema.safeParse({ assignmentId: "not-a-uuid" })
        .success,
    ).toBe(false);
    expect(
      teacherSubmissionListQuerySchema.safeParse({
        from: "2026-12-20",
        to: "2026-12-22",
      }).success,
    ).toBe(true);
  });

  it("validates gradebook status filters including NOT_SUBMITTED", () => {
    expect(
      gradebookQuerySchema.parse({ status: "NOT_SUBMITTED", sort: "finalScore" }),
    ).toMatchObject({ status: "NOT_SUBMITTED", sort: "finalScore" });
    expect(gradebookQuerySchema.safeParse({ status: "UNKNOWN" }).success).toBe(
      false,
    );
  });

  it("enforces marks adjustment scope rules and range", () => {
    expect(
      marksAdjustmentSchema.parse({
        newScore: 12,
        reason: "Reviewed manual work",
      }),
    ).toMatchObject({ scope: "ASSIGNMENT", newScore: 12 });
    expect(
      marksAdjustmentSchema.safeParse({
        scope: "QUESTION",
        newScore: 5,
        reason: "Adjusted after review",
      }).success,
    ).toBe(false);
    expect(
      marksAdjustmentSchema.safeParse({
        scope: "ASSIGNMENT",
        assignmentQuestionId: ID,
        newScore: 5,
        reason: "Adjusted after review",
      }).success,
    ).toBe(false);
    expect(
      marksAdjustmentSchema.safeParse({
        newScore: -1,
        reason: "Adjusted after review",
      }).success,
    ).toBe(false);
    expect(
      marksAdjustmentSchema.safeParse({
        newScore: 5,
        reason: "tiny",
      }).success,
    ).toBe(false);
    expect(
      marksAdjustmentSchema.safeParse({
        scope: "QUESTION",
        assignmentQuestionId: ID,
        newScore: 5,
        reason: "Adjusted after review",
        overrideReason: "  no  ",
      }).success,
    ).toBe(false);
  });

  it("validates feedback payloads", () => {
    expect(gradeFeedbackUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      gradeFeedbackUpdateSchema.safeParse({ feedback: "  " }),
    ).toMatchObject({ success: true, data: { feedback: null } });
    expect(
      gradeFeedbackUpdateSchema.safeParse({
        questionFeedback: [{ assignmentQuestionId: ID, feedback: "Good" }],
      }).success,
    ).toBe(true);
    expect(
      gradeFeedbackUpdateSchema.safeParse({
        questionFeedback: [
          { assignmentQuestionId: ID, feedback: "One" },
          { assignmentQuestionId: ID, feedback: "Two" },
        ],
      }).success,
    ).toBe(false);
  });

  it("normalizes optional finalize feedback", () => {
    expect(gradeFinalizeSchema.parse({})).toEqual({});
    expect(gradeFinalizeSchema.parse({ feedback: "  " })).toEqual({
      feedback: null,
    });
    expect(
      gradeFinalizeSchema.safeParse({ overrideReason: "tiny" }).success,
    ).toBe(false);
  });

  it("requires assignmentId for assignment-results exports", () => {
    expect(
      teacherExportQuerySchema.safeParse({ type: "assignment-results" }).success,
    ).toBe(false);
    expect(
      teacherExportQuerySchema.parse({
        type: "assignment-results",
        assignmentId: ID,
      }),
    ).toMatchObject({ format: "csv" });
    expect(
      teacherExportQuerySchema.safeParse({
        type: "lab-performance",
        format: "pdf",
      }).success,
    ).toBe(true);
    expect(
      teacherExportQuerySchema.safeParse({
        type: "lab-performance",
        format: "xlsx",
      }).success,
    ).toBe(false);
  });

  it("validates admin grade list queries", () => {
    const parsed = adminGradeListQuerySchema.parse({
      labId: ID,
      assignmentId: OTHER_ID,
      q: " Aarav ",
      page: "1",
    });
    expect(parsed).toMatchObject({
      labId: ID,
      assignmentId: OTHER_ID,
      q: "Aarav",
      page: 1,
    });
    expect(
      adminGradeListQuerySchema.safeParse({ pageSize: "101" }).success,
    ).toBe(false);
  });
});
