import { z } from "zod";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const uuidSchema = z.uuid({ error: "A valid ID is required" });
const dateTimeStringSchema = z
  .string()
  .min(1, "A date and time is required")
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Enter a valid date and time",
  });

const optionalTrimmedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => (value && value.length > 0 ? value : null));

// Patch variant: omitted keys stay undefined so partial updates do not wipe
// existing values, while null or blank text clears the field.
const patchTrimmedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value && value.length > 0 ? value : null))
    .optional();

const requiredText = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be ${max} characters or fewer`);

export const overrideReasonSchema = z
  .string()
  .trim()
  .min(5, "Provide an override reason of at least 5 characters")
  .max(500, "Override reason must be 500 characters or fewer");

const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const hasMutationField = (
  value: Record<string, unknown>,
  ignored: string[] = ["overrideReason"],
) =>
  Object.entries(value).some(
    ([key, entry]) => !ignored.includes(key) && entry !== undefined,
  );

// ---------------------------------------------------------------------------
// Enums and status queries
// ---------------------------------------------------------------------------

export const assignmentStatusSchema = z.enum([
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
]);
export const problemStatusSchema = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);
export const problemVisibilitySchema = z.enum(["PUBLIC", "LAB", "ASSIGNMENT"]);
export const problemStatusActionSchema = z.object({
  status: problemStatusSchema,
  overrideReason: overrideReasonSchema.optional(),
});
export const difficultySchema = z.enum(["EASY", "MEDIUM", "HARD"]);
export const languageSchema = z.enum([
  "PYTHON",
  "C",
  "CPP",
  "JAVA",
  "JAVASCRIPT",
]);
export const enrollmentStatusSchema = z.enum([
  "ACTIVE",
  "DROPPED",
  "COMPLETED",
]);

// ---------------------------------------------------------------------------
// Problems, starter templates, and test cases
// ---------------------------------------------------------------------------

const starterCodeSchema = z
  .string()
  .max(20_000, "Starter code must be 20,000 characters or fewer")
  .refine((value) => value.trim().length > 0, "Starter code cannot be blank");

export const problemTemplateInputSchema = z.object({
  language: languageSchema,
  starterCode: starterCodeSchema,
});

export const problemTemplatesSchema = z
  .array(problemTemplateInputSchema)
  .max(5, "A problem can have at most one template per language")
  .superRefine((templates, context) => {
    const seen = new Set<string>();
    templates.forEach((template, index) => {
      if (seen.has(template.language)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate starter template for ${template.language}`,
          path: [index, "language"],
        });
      }
      seen.add(template.language);
    });
  });

const testCasePayloadFields = {
  input: z.string().max(10_000, "Test input must be 10,000 characters or fewer"),
  expectedOutput: z
    .string()
    .max(10_000, "Expected output must be 10,000 characters or fewer"),
  explanation: optionalTrimmedText(2000),
  isHidden: z.boolean().default(true),
};

const testCaseUpdateFields = {
  input: z
    .string()
    .max(10_000, "Test input must be 10,000 characters or fewer")
    .optional(),
  expectedOutput: z
    .string()
    .max(10_000, "Expected output must be 10,000 characters or fewer")
    .optional(),
  explanation: patchTrimmedText(2000),
  isHidden: z.boolean().optional(),
};

const timeLimitMsSchema = z.coerce
  .number()
  .int("Time limit must be a whole number of milliseconds")
  .min(100, "Time limit must be at least 100 ms")
  .max(30_000, "Time limit must be 30,000 ms or fewer");

const memoryLimitKbSchema = z.coerce
  .number()
  .int("Memory limit must be a whole number of kilobytes")
  .min(1024, "Memory limit must be at least 1024 KB")
  .max(1_048_576, "Memory limit must be 1,048,576 KB or fewer");

export const problemCreateSchema = z.object({
  title: requiredText(3, 160, "Title"),
  description: requiredText(3, 10_000, "Description"),
  inputFormat: optionalTrimmedText(5000),
  outputFormat: optionalTrimmedText(5000),
  constraints: optionalTrimmedText(5000),
  difficulty: difficultySchema,
  visibility: problemVisibilitySchema.default("LAB"),
  labId: uuidSchema.optional().nullable(),
  timeLimitMs: timeLimitMsSchema.default(2000),
  memoryLimitKb: memoryLimitKbSchema.default(262144),
  templates: problemTemplatesSchema.default([]),
  testCases: z
    .array(z.object(testCasePayloadFields))
    .max(50, "A problem can have at most 50 test cases")
    .default([]),
});

/** Teacher-created problems are always scoped to the teacher's active lab. */
export const teacherProblemCreateSchema = problemCreateSchema.omit({
  labId: true,
  visibility: true,
});

export const problemUpdateSchema = z
  .object({
    title: requiredText(3, 160, "Title").optional(),
    description: requiredText(3, 10_000, "Description").optional(),
    inputFormat: patchTrimmedText(5000),
    outputFormat: patchTrimmedText(5000),
    constraints: patchTrimmedText(5000),
    difficulty: difficultySchema.optional(),
    timeLimitMs: timeLimitMsSchema.optional(),
    memoryLimitKb: memoryLimitKbSchema.optional(),
    templates: problemTemplatesSchema.optional(),
    overrideReason: overrideReasonSchema.optional(),
  })
  .refine((value) => hasMutationField(value), {
    message: "Provide at least one field to update",
  });

export const testCaseCreateSchema = z.object({
  ...testCasePayloadFields,
  order: z.coerce.number().int().min(1).max(1000).optional(),
  overrideReason: overrideReasonSchema.optional(),
});

export const testCaseUpdateSchema = z
  .object({
    ...testCaseUpdateFields,
    order: z.coerce.number().int().min(1).max(1000).optional(),
    overrideReason: overrideReasonSchema.optional(),
  })
  .refine((value) => hasMutationField(value), {
    message: "Provide at least one field to update",
  });

export const testCaseReorderSchema = z.object({
  testCaseIds: z
    .array(uuidSchema)
    .min(1, "Choose the test cases to reorder")
    .max(100),
  overrideReason: overrideReasonSchema.optional(),
});

export const problemListQuerySchema = z.object({
  ...paginationFields,
  q: z.string().trim().max(120).optional(),
  difficulty: difficultySchema.optional(),
  status: problemStatusSchema.optional(),
  visibility: problemVisibilitySchema.optional(),
  labId: uuidSchema.optional(),
});

// ---------------------------------------------------------------------------
// Assignments and assignment questions
// ---------------------------------------------------------------------------

const assignmentBatchIdsSchema = z
  .array(uuidSchema)
  .max(100, "An assignment can target at most 100 batches")
  .superRefine((ids, context) => {
    const seen = new Set<string>();
    ids.forEach((id, index) => {
      if (seen.has(id)) {
        context.addIssue({
          code: "custom",
          message: "Each batch can only be targeted once",
          path: [index],
        });
      }
      seen.add(id);
    });
  });

const assignmentCreateFields = {
  title: requiredText(3, 160, "Title"),
  description: requiredText(3, 10_000, "Description"),
  instructions: optionalTrimmedText(10_000),
  courseId: uuidSchema.optional().nullable(),
  startAt: dateTimeStringSchema,
  dueAt: dateTimeStringSchema,
  allowLateSubmission: z.boolean().default(false),
  latePenaltyPercent: z.coerce
    .number()
    .int("Late penalty must be a whole number")
    .min(0, "Late penalty cannot be negative")
    .max(100, "Late penalty must be 100% or less")
    .default(0),
  batchIds: assignmentBatchIdsSchema.default([]),
};

const validAssignmentWindow = (value: { startAt?: string; dueAt?: string }) =>
  !value.startAt ||
  !value.dueAt ||
  new Date(value.dueAt).getTime() > new Date(value.startAt).getTime();

export const assignmentCreateSchema = z
  .object(assignmentCreateFields)
  .refine(validAssignmentWindow, {
    message: "Deadline must be after the start time",
    path: ["dueAt"],
  });

/**
 * Teacher-created assignments never accept a client-supplied lab ID.
 * Unknown keys such as `labId` are stripped by Zod; the service always derives
 * ownership from the teacher's active TeacherLabAssignment.
 */
export const teacherAssignmentCreateSchema = assignmentCreateSchema;

/** Super admins must explicitly choose the lab that owns the assignment. */
export const adminAssignmentCreateSchema = assignmentCreateSchema.extend({
  labId: uuidSchema,
});

export const assignmentUpdateSchema = z
  .object({
    title: requiredText(3, 160, "Title").optional(),
    description: requiredText(3, 10_000, "Description").optional(),
    instructions: patchTrimmedText(10_000),
    courseId: uuidSchema.optional().nullable(),
    startAt: dateTimeStringSchema.optional(),
    dueAt: dateTimeStringSchema.optional(),
    allowLateSubmission: z.boolean().optional(),
    latePenaltyPercent: z.coerce
      .number()
      .int("Late penalty must be a whole number")
      .min(0, "Late penalty cannot be negative")
      .max(100, "Late penalty must be 100% or less")
      .optional(),
    batchIds: assignmentBatchIdsSchema.optional(),
    overrideReason: overrideReasonSchema.optional(),
  })
  .refine((value) => hasMutationField(value), {
    message: "Provide at least one field to update",
  })
  .refine(validAssignmentWindow, {
    message: "Deadline must be after the start time",
    path: ["dueAt"],
  });

export const assignmentQuestionAddSchema = z.object({
  problemId: uuidSchema,
  points: z.coerce
    .number()
    .int("Points must be a whole number")
    .min(1, "Points must be at least 1")
    .max(1000, "Points must be 1000 or fewer"),
  order: z.coerce.number().int().min(1).max(1000).optional(),
  overrideReason: overrideReasonSchema.optional(),
});

export const assignmentQuestionUpdateSchema = z
  .object({
    points: z.coerce
      .number()
      .int("Points must be a whole number")
      .min(1, "Points must be at least 1")
      .max(1000, "Points must be 1000 or fewer")
      .optional(),
    order: z.coerce.number().int().min(1).max(1000).optional(),
    overrideReason: overrideReasonSchema.optional(),
  })
  .refine((value) => hasMutationField(value), {
    message: "Provide at least one field to update",
  });

export const assignmentQuestionReorderSchema = z.object({
  questionIds: z
    .array(uuidSchema)
    .min(1, "Choose the questions to reorder")
    .max(200),
  overrideReason: overrideReasonSchema.optional(),
});

export const assignmentActionSchema = z.object({
  overrideReason: overrideReasonSchema.optional(),
});

export const assignmentUnpublishSchema = z.object({
  overrideReason: overrideReasonSchema,
});

export const assignmentListQuerySchema = z.object({
  ...paginationFields,
  q: z.string().trim().max(120).optional(),
  status: assignmentStatusSchema.optional(),
  labId: uuidSchema.optional(),
});

// ---------------------------------------------------------------------------
// Teacher lab roster queries
// ---------------------------------------------------------------------------

export const teacherRosterQuerySchema = z.object({
  ...paginationFields,
  q: z.string().trim().max(120).optional(),
  status: enrollmentStatusSchema.optional(),
  batchId: uuidSchema.optional(),
});

export const teacherLabSelectionSchema = z.object({
  labId: uuidSchema,
});

// ---------------------------------------------------------------------------
// Inferred input types
// ---------------------------------------------------------------------------

export type AssignmentStatusValue = z.infer<typeof assignmentStatusSchema>;
export type ProblemStatusValue = z.infer<typeof problemStatusSchema>;
export type ProblemVisibilityValue = z.infer<typeof problemVisibilitySchema>;
export type DifficultyValue = z.infer<typeof difficultySchema>;
export type LanguageValue = z.infer<typeof languageSchema>;

export type ProblemCreateInput = z.infer<typeof problemCreateSchema>;
export type TeacherProblemCreateInput = z.infer<
  typeof teacherProblemCreateSchema
>;
export type ProblemUpdateInput = z.infer<typeof problemUpdateSchema>;
export type ProblemStatusActionInput = z.infer<
  typeof problemStatusActionSchema
>;
export type TestCaseCreateInput = z.infer<typeof testCaseCreateSchema>;
export type TestCaseUpdateInput = z.infer<typeof testCaseUpdateSchema>;
export type TestCaseReorderInput = z.infer<typeof testCaseReorderSchema>;
export type ProblemListQuery = z.infer<typeof problemListQuerySchema>;

export type AssignmentCreateInput = z.infer<typeof assignmentCreateSchema>;
export type TeacherAssignmentCreateInput = z.infer<
  typeof teacherAssignmentCreateSchema
>;
export type AdminAssignmentCreateInput = z.infer<
  typeof adminAssignmentCreateSchema
>;
export type AssignmentUpdateInput = z.infer<typeof assignmentUpdateSchema>;
export type AssignmentQuestionAddInput = z.infer<
  typeof assignmentQuestionAddSchema
>;
export type AssignmentQuestionUpdateInput = z.infer<
  typeof assignmentQuestionUpdateSchema
>;
export type AssignmentQuestionReorderInput = z.infer<
  typeof assignmentQuestionReorderSchema
>;
export type AssignmentActionInput = z.infer<typeof assignmentActionSchema>;
export type AssignmentUnpublishInput = z.infer<
  typeof assignmentUnpublishSchema
>;
export type AssignmentListQuery = z.infer<typeof assignmentListQuerySchema>;
export type TeacherRosterQuery = z.infer<typeof teacherRosterQuerySchema>;
export type TeacherLabSelectionInput = z.infer<
  typeof teacherLabSelectionSchema
>;
