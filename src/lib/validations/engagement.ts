import { z } from "zod";

const uuidSchema = z.uuid({ error: "A valid ID is required" });

const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const leaderboardScopeSchema = z.enum(["COLLEGE", "DEPARTMENT", "LAB"]);
export const leaderboardPeriodSchema = z.enum([
  "ALL_TIME",
  "WEEKLY",
  "MONTHLY",
]);

function validateScopeIdFormat(
  value: { scopeId?: string },
  context: z.RefinementCtx,
) {
  if (value.scopeId && !uuidSchema.safeParse(value.scopeId).success) {
    context.addIssue({
      code: "custom",
      path: ["scopeId"],
      message: "A valid scope ID is required",
    });
  }
}

/** Admin scopes resolve server-side, so department/lab scopes require an ID. */
function validateAdminScope(
  value: { scope?: "COLLEGE" | "DEPARTMENT" | "LAB"; scopeId?: string },
  context: z.RefinementCtx,
) {
  if (value.scope && value.scope !== "COLLEGE" && !value.scopeId) {
    context.addIssue({
      code: "custom",
      path: ["scopeId"],
      message: `Choose a ${value.scope.toLowerCase()} for this leaderboard scope`,
    });
  }
  validateScopeIdFormat(value, context);
}

/** Students always read their own department, so only lab scope needs an ID. */
function validateStudentScope(
  value: { scope?: "COLLEGE" | "DEPARTMENT" | "LAB"; scopeId?: string },
  context: z.RefinementCtx,
) {
  if (value.scope === "LAB" && !value.scopeId) {
    context.addIssue({
      code: "custom",
      path: ["scopeId"],
      message: "Choose an enrolled lab for this leaderboard scope",
    });
  }
  validateScopeIdFormat(value, context);
}

export const adminLeaderboardQuerySchema = z
  .object({
    scope: leaderboardScopeSchema.default("COLLEGE"),
    scopeId: z.string().trim().max(64).optional(),
    period: leaderboardPeriodSchema.default("ALL_TIME"),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .superRefine(validateAdminScope);

export const teacherLeaderboardQuerySchema = z
  .object({
    scope: z.enum(["LAB", "COLLEGE"]).default("LAB"),
    scopeId: z.string().trim().max(64).optional(),
    period: leaderboardPeriodSchema.default("ALL_TIME"),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .superRefine(validateScopeIdFormat);

export const studentLeaderboardQuerySchema = z
  .object({
    scope: leaderboardScopeSchema.default("COLLEGE"),
    scopeId: z.string().trim().max(64).optional(),
    period: leaderboardPeriodSchema.default("ALL_TIME"),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .superRefine(validateStudentScope);

export const leaderboardWeightsSchema = z.object({
  easyPoints: z.coerce.number().int().min(0).max(1_000),
  mediumPoints: z.coerce.number().int().min(0).max(1_000),
  hardPoints: z.coerce.number().int().min(0).max(1_000),
  assignmentMaxPoints: z.coerce.number().int().min(0).max(1_000),
  assignmentPointsCap: z.coerce.number().int().min(0).max(100_000),
  streakPointsPerDay: z.coerce.number().int().min(0).max(1_000),
  streakCapDays: z.coerce.number().int().min(0).max(3_660),
  activeDayPoints: z.coerce.number().int().min(0).max(1_000),
  activeDaysCap: z.coerce.number().int().min(0).max(3_660),
});

export const leaderboardWeightsUpdateSchema = leaderboardWeightsSchema
  .partial()
  .refine(
    (value) => Object.values(value).some((entry) => entry !== undefined),
    { message: "Provide at least one leaderboard weight to update" },
  );

export const leaderboardRebuildSchema = z
  .object({
    scope: leaderboardScopeSchema.optional(),
    scopeId: z.string().trim().max(64).optional(),
    period: leaderboardPeriodSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.scope && value.scope !== "COLLEGE" && !value.scopeId) {
      context.addIssue({
        code: "custom",
        path: ["scopeId"],
        message: `Choose a ${value.scope.toLowerCase()} to rebuild`,
      });
    }
    if (value.scopeId && !value.scope) {
      context.addIssue({
        code: "custom",
        path: ["scope"],
        message: "Choose a scope for the selected scope ID",
      });
    }
    validateScopeIdFormat(value, context);
  });

export const notificationListQuerySchema = z.object({
  ...paginationFields,
  unreadOnly: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export const searchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(2, "Search needs at least 2 characters")
    .max(100, "Search must be 100 characters or fewer"),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export const adminReportQuerySchema = z
  .object({
    type: z.enum([
      "leaderboard",
      "department-performance",
      "lab-performance",
      "analytics-summary",
    ]),
    format: z.enum(["csv", "pdf"]).default("csv"),
    scope: leaderboardScopeSchema.default("COLLEGE"),
    scopeId: z.string().trim().max(64).optional(),
    period: leaderboardPeriodSchema.default("ALL_TIME"),
  })
  .superRefine((value, context) => {
    validateScopeIdFormat(value, context);
    if (value.type === "leaderboard") {
      validateAdminScope({ scope: value.scope, scopeId: value.scopeId }, context);
    }
  });

export const teacherReportQuerySchema = z
  .object({
    type: z.enum(["leaderboard", "lab-performance", "assignment-results"]),
    format: z.enum(["csv", "pdf"]).default("csv"),
    period: leaderboardPeriodSchema.default("ALL_TIME"),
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

export type AdminLeaderboardQuery = z.infer<typeof adminLeaderboardQuerySchema>;
export type TeacherLeaderboardQuery = z.infer<
  typeof teacherLeaderboardQuerySchema
>;
export type StudentLeaderboardQuery = z.infer<
  typeof studentLeaderboardQuerySchema
>;
export type LeaderboardWeightsUpdateInput = z.infer<
  typeof leaderboardWeightsUpdateSchema
>;
export type LeaderboardRebuildInput = z.infer<typeof leaderboardRebuildSchema>;
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export type SearchQuery = z.infer<typeof searchQuerySchema>;
export type AdminReportQuery = z.infer<typeof adminReportQuerySchema>;
export type TeacherReportQuery = z.infer<typeof teacherReportQuerySchema>;
