import { z } from "zod";

const uuidSchema = z.uuid({ error: "A valid ID is required" });

const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const dateBoundarySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}/, "Enter a valid date")
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Enter a valid date",
  });

const optionalFeedbackSchema = z
  .string()
  .trim()
  .max(4000, "Feedback must be 4000 characters or fewer")
  .nullable()
  .transform((value) => (value && value.length > 0 ? value : null))
  .optional();

export const gradeStatusSchema = z.enum([
  "PENDING",
  "AUTO_GRADED",
  "NEEDS_REVIEW",
  "REVIEWED",
]);

export const submissionStatusFilterSchema = z.enum([
  "PENDING",
  "RUNNING",
  "ACCEPTED",
  "WRONG_ANSWER",
  "TIME_LIMIT_EXCEEDED",
  "MEMORY_LIMIT_EXCEEDED",
  "COMPILATION_ERROR",
  "RUNTIME_ERROR",
  "SYSTEM_ERROR",
]);

export const overrideReasonSchema = z
  .string()
  .trim()
  .min(5, "Provide an override reason of at least 5 characters")
  .max(500, "Override reason must be 500 characters or fewer");

// ---------------------------------------------------------------------------
// Teacher submission review queries
// ---------------------------------------------------------------------------

export const teacherSubmissionListQuerySchema = z
  .object({
    ...paginationFields,
    q: z.string().trim().max(120).optional(),
    assignmentId: uuidSchema.optional(),
    studentId: uuidSchema.optional(),
    batchId: uuidSchema.optional(),
    status: submissionStatusFilterSchema.optional(),
    kind: z.enum(["submissions", "runs", "all"]).default("submissions"),
    from: dateBoundarySchema.optional(),
    to: dateBoundarySchema.optional(),
    sort: z
      .enum(["submittedAt", "student", "status", "problem"])
      .default("submittedAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
  })
  .refine(
    (value) =>
      !value.from ||
      !value.to ||
      new Date(value.from).getTime() <= new Date(value.to).getTime(),
    { message: "The start date must be before the end date", path: ["to"] },
  );

export const teacherSubmissionDetailQuerySchema = z.object({
  compareId: uuidSchema.optional(),
});

// ---------------------------------------------------------------------------
// Gradebook and evaluations
// ---------------------------------------------------------------------------

export const gradebookQuerySchema = z.object({
  ...paginationFields,
  assignmentId: uuidSchema.optional(),
  q: z.string().trim().max(120).optional(),
  batchId: uuidSchema.optional(),
  status: z
    .enum([
      "NOT_SUBMITTED",
      "PENDING",
      "AUTO_GRADED",
      "NEEDS_REVIEW",
      "REVIEWED",
    ])
    .optional(),
  sort: z
    .enum(["student", "status", "finalScore", "submittedAt"])
    .default("student"),
  order: z.enum(["asc", "desc"]).default("asc"),
});

export const marksAdjustmentSchema = z
  .object({
    scope: z.enum(["ASSIGNMENT", "QUESTION"]).default("ASSIGNMENT"),
    assignmentQuestionId: uuidSchema.optional(),
    newScore: z.coerce
      .number()
      .int("Marks must be a whole number")
      .min(0, "Marks cannot be negative")
      .max(200_000, "Marks value is too large"),
    reason: z
      .string()
      .trim()
      .min(5, "Provide an adjustment reason of at least 5 characters")
      .max(500, "Adjustment reason must be 500 characters or fewer"),
    overrideReason: overrideReasonSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.scope === "QUESTION" && !value.assignmentQuestionId) {
      context.addIssue({
        code: "custom",
        path: ["assignmentQuestionId"],
        message: "Select the assignment question to adjust",
      });
    }
    if (value.scope === "ASSIGNMENT" && value.assignmentQuestionId) {
      context.addIssue({
        code: "custom",
        path: ["assignmentQuestionId"],
        message: "Assignment-level adjustments cannot target a question",
      });
    }
  });

export const gradeFeedbackUpdateSchema = z
  .object({
    feedback: optionalFeedbackSchema,
    questionFeedback: z
      .array(
        z.object({
          assignmentQuestionId: uuidSchema,
          feedback: optionalFeedbackSchema,
        }),
      )
      .max(200)
      .optional(),
    overrideReason: overrideReasonSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.feedback === undefined &&
      (!value.questionFeedback || value.questionFeedback.length === 0)
    ) {
      context.addIssue({
        code: "custom",
        path: ["feedback"],
        message: "Provide assignment or question feedback to update",
      });
    }
    if (value.questionFeedback) {
      const seen = new Set<string>();
      value.questionFeedback.forEach((entry, index) => {
        if (seen.has(entry.assignmentQuestionId)) {
          context.addIssue({
            code: "custom",
            path: ["questionFeedback", index, "assignmentQuestionId"],
            message: "Each question may only appear once",
          });
        }
        seen.add(entry.assignmentQuestionId);
      });
    }
  });

export const gradeFinalizeSchema = z.object({
  feedback: optionalFeedbackSchema,
  overrideReason: overrideReasonSchema.optional(),
});

export const gradeDetailQuerySchema = z.object({
  assignmentId: uuidSchema,
});

export const gradeRecalculateSchema = z.object({
  overrideReason: overrideReasonSchema.optional(),
});

export const adminGradeListQuerySchema = z.object({
  ...paginationFields,
  labId: uuidSchema.optional(),
  assignmentId: uuidSchema.optional(),
  q: z.string().trim().max(120).optional(),
});

export const teacherAnalyticsQuerySchema = z.object({
  assignmentId: uuidSchema.optional(),
});

// ---------------------------------------------------------------------------
// Exports and student evaluation
// ---------------------------------------------------------------------------

export const teacherExportQuerySchema = z
  .object({
    type: z.enum(["lab-performance", "assignment-results"]),
    format: z.enum(["csv", "pdf"]).default("csv"),
    assignmentId: uuidSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.type === "assignment-results" && !value.assignmentId) {
      context.addIssue({
        code: "custom",
        path: ["assignmentId"],
        message: "Choose an assignment to export results",
      });
    }
  });

export const studentGradeListQuerySchema = z.object({
  ...paginationFields,
});

export type TeacherSubmissionListQuery = z.infer<
  typeof teacherSubmissionListQuerySchema
>;
export type TeacherSubmissionDetailQuery = z.infer<
  typeof teacherSubmissionDetailQuerySchema
>;
export type GradebookQuery = z.infer<typeof gradebookQuerySchema>;
export type MarksAdjustmentInput = z.infer<typeof marksAdjustmentSchema>;
export type GradeFeedbackUpdateInput = z.infer<
  typeof gradeFeedbackUpdateSchema
>;
export type GradeFinalizeInput = z.infer<typeof gradeFinalizeSchema>;
export type TeacherExportQuery = z.infer<typeof teacherExportQuerySchema>;
export type StudentGradeListQuery = z.infer<
  typeof studentGradeListQuerySchema
>;
export type GradeRecalculateInput = z.infer<typeof gradeRecalculateSchema>;
export type AdminGradeListQuery = z.infer<typeof adminGradeListQuerySchema>;
export type TeacherAnalyticsQuery = z.infer<typeof teacherAnalyticsQuerySchema>;
