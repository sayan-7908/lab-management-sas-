import { z } from "zod";

export const submissionLanguageSchema = z.enum(
  ["PYTHON", "C", "CPP", "JAVA", "JAVASCRIPT"],
  { error: "Choose a supported programming language" },
);

export const submissionStatusSchema = z.enum([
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

const uuidSchema = z.uuid({ error: "A valid ID is required" });

const sourceCodeSchema = z
  .string({ error: "Source code is required" })
  .min(1, "Source code is required")
  .max(200_000, "Source code is too large")
  .refine((value) => value.trim().length > 0, {
    message: "Source code cannot be empty",
  });

const assignmentIdSchema = uuidSchema.optional().nullable();

export const studentRunSchema = z.object({
  problemId: uuidSchema,
  assignmentId: assignmentIdSchema,
  language: submissionLanguageSchema,
  sourceCode: sourceCodeSchema,
  customInput: z
    .string()
    .max(100_000, "Custom input is too large")
    .optional()
    .nullable(),
});

export const studentSubmitSchema = z.object({
  problemId: uuidSchema,
  assignmentId: assignmentIdSchema,
  language: submissionLanguageSchema,
  sourceCode: sourceCodeSchema,
});

export const studentSubmissionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  kind: z.enum(["all", "submissions", "runs"]).default("all"),
  status: submissionStatusSchema.optional(),
});

export const studentProblemListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
  solved: z.enum(["all", "solved", "unsolved"]).default("all"),
});

export const studentProblemDetailQuerySchema = z.object({
  assignmentId: uuidSchema.optional(),
});

export type StudentRunInput = z.infer<typeof studentRunSchema>;
export type StudentSubmitInput = z.infer<typeof studentSubmitSchema>;
export type StudentSubmissionListQuery = z.infer<
  typeof studentSubmissionListQuerySchema
>;
export type StudentProblemListQueryInput = z.infer<
  typeof studentProblemListQuerySchema
>;
