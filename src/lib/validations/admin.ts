import { z } from "zod";
import { emailSchema } from "@/lib/validations/auth";

const uuidSchema = z.uuid({ error: "A valid ID is required" });
const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in YYYY-MM-DD format")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)), {
    message: "Enter a valid date",
  });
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
// Patch variant: an omitted key stays undefined so partial updates do not wipe
// existing values, while null or blank text clears the field.
const patchTrimmedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value && value.length > 0 ? value : null))
    .optional();
const createIdentifierField = () =>
  z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((value) => (value && value.length > 0 ? value.toUpperCase() : null));
const patchIdentifierField = () =>
  z
    .string()
    .trim()
    .max(40)
    .nullable()
    .transform((value) => (value && value.length > 0 ? value.toUpperCase() : null))
    .optional();
const admissionYearSchema = z.coerce
  .number()
  .int("Admission year must be a whole number")
  .min(2000, "Admission year must be 2000 or later")
  .max(2100, "Admission year must be 2100 or earlier");
const creditsSchema = z.coerce
  .number()
  .int("Credits must be a whole number")
  .min(0, "Credits cannot be negative")
  .max(30, "Credits must be 30 or fewer");
const capacitySchema = z.coerce
  .number()
  .int("Capacity must be a whole number")
  .min(1, "Capacity must be at least 1")
  .max(1000, "Capacity must be 1000 or fewer");
const requiredText = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be ${max} characters or fewer`);
const codeSchema = (label: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .min(2, `${label} must be at least 2 characters`)
    .max(24, `${label} must be 24 characters or fewer`)
    .regex(/^[A-Z0-9][A-Z0-9-]*$/, `${label} may only contain letters, numbers, and hyphens`);
const timeSchema = z
  .string()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "Use 24-hour time in HH:mm format");

const atLeastOneField = (value: Record<string, unknown>) =>
  Object.values(value).some((entry) => entry !== undefined);

// ---------------------------------------------------------------------------
// Departments, sessions, semesters, batches, and courses
// ---------------------------------------------------------------------------

export const departmentCreateSchema = z.object({
  code: codeSchema("Department code"),
  name: requiredText(2, 120, "Department name"),
  shortName: optionalTrimmedText(24),
  isActive: z.boolean().default(true),
});

export const departmentUpdateSchema = z
  .object({
    code: codeSchema("Department code").optional(),
    name: requiredText(2, 120, "Department name").optional(),
    shortName: patchTrimmedText(24),
    isActive: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const academicSessionCreateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{4}$/, "Use a session name like 2026-2027"),
    startDate: dateStringSchema,
    endDate: dateStringSchema,
    isActive: z.boolean().default(false),
  })
  .refine((value) => value.endDate > value.startDate, {
    message: "End date must be after the start date",
    path: ["endDate"],
  });

export const academicSessionUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{4}$/, "Use a session name like 2026-2027")
      .optional(),
    startDate: dateStringSchema.optional(),
    endDate: dateStringSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" })
  .refine(
    (value) =>
      !value.startDate || !value.endDate || value.endDate > value.startDate,
    { message: "End date must be after the start date", path: ["endDate"] },
  );

export const semesterCreateSchema = z.object({
  number: z.coerce
    .number()
    .int("Semester number must be a whole number")
    .min(1, "Semester number must be between 1 and 8")
    .max(8, "Semester number must be between 1 and 8"),
  label: requiredText(2, 40, "Semester label"),
});

export const semesterUpdateSchema = semesterCreateSchema
  .partial()
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const batchCreateSchema = z.object({
  code: codeSchema("Batch code"),
  name: requiredText(2, 120, "Batch name"),
  departmentId: uuidSchema,
  admissionYear: admissionYearSchema,
  entrySessionId: uuidSchema.optional().nullable(),
});

export const batchUpdateSchema = batchCreateSchema
  .partial()
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const courseCreateSchema = z.object({
  code: codeSchema("Course code"),
  name: requiredText(2, 160, "Course name"),
  departmentId: uuidSchema,
  semesterId: uuidSchema.optional().nullable(),
  credits: creditsSchema.optional().nullable(),
  isActive: z.boolean().default(true),
});

export const courseUpdateSchema = z
  .object({
    code: codeSchema("Course code").optional(),
    name: requiredText(2, 160, "Course name").optional(),
    departmentId: uuidSchema.optional(),
    semesterId: uuidSchema.optional().nullable(),
    credits: creditsSchema.optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

// ---------------------------------------------------------------------------
// Student and teacher accounts
// ---------------------------------------------------------------------------

const personNameSchema = requiredText(2, 120, "Name");
const phoneSchema = optionalTrimmedText(20);
const userStatusSchema = z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]);

export const studentCreateSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  phone: phoneSchema,
  studentId: createIdentifierField(),
  departmentId: uuidSchema,
  currentSemesterId: uuidSchema,
  batchId: uuidSchema.optional().nullable(),
  rollNumber: optionalTrimmedText(40),
  admissionYear: admissionYearSchema,
  status: userStatusSchema.default("ACTIVE"),
});

export const studentUpdateSchema = z
  .object({
    name: personNameSchema.optional(),
    email: emailSchema.optional(),
    phone: patchTrimmedText(20),
    studentId: patchIdentifierField(),
    departmentId: uuidSchema.optional(),
    currentSemesterId: uuidSchema.optional(),
    batchId: uuidSchema.optional().nullable(),
    rollNumber: patchTrimmedText(40),
    admissionYear: admissionYearSchema.optional(),
    status: userStatusSchema.optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const teacherCreateSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  phone: phoneSchema,
  teacherId: createIdentifierField(),
  departmentId: uuidSchema,
  designation: optionalTrimmedText(80),
  joiningDate: dateStringSchema.optional().nullable(),
  status: userStatusSchema.default("ACTIVE"),
});

export const teacherUpdateSchema = z
  .object({
    name: personNameSchema.optional(),
    email: emailSchema.optional(),
    phone: patchTrimmedText(20),
    teacherId: patchIdentifierField(),
    departmentId: uuidSchema.optional(),
    designation: patchTrimmedText(80),
    joiningDate: dateStringSchema.optional().nullable(),
    status: userStatusSchema.optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const userStatusUpdateSchema = z.object({
  status: userStatusSchema,
  reason: optionalTrimmedText(240),
});

// ---------------------------------------------------------------------------
// Labs, teacher assignments, batches, enrollments, and schedules
// ---------------------------------------------------------------------------

const labStatusSchema = z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]);

export const labCreateSchema = z.object({
  code: codeSchema("Lab code"),
  name: requiredText(2, 120, "Lab name"),
  roomNumber: requiredText(1, 40, "Room number"),
  capacity: capacitySchema,
  description: optionalTrimmedText(2000),
  status: z.enum(["DRAFT", "ACTIVE"]).default("DRAFT"),
  teacherId: uuidSchema.optional().nullable(),
});

export const labUpdateSchema = z
  .object({
    code: codeSchema("Lab code").optional(),
    name: requiredText(2, 120, "Lab name").optional(),
    roomNumber: requiredText(1, 40, "Room number").optional(),
    capacity: capacitySchema.optional(),
    description: patchTrimmedText(2000),
    status: labStatusSchema.optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const labTeacherAssignSchema = z.object({
  teacherId: uuidSchema,
  reason: optionalTrimmedText(240),
});

export const labBatchCreateSchema = z.object({
  batchId: uuidSchema,
  academicSessionId: uuidSchema.optional(),
  enrollStudents: z.boolean().default(true),
});

export const labEnrollmentCreateSchema = z.object({
  studentId: uuidSchema,
  academicSessionId: uuidSchema.optional(),
});

export const labEnrollmentUpdateSchema = z.object({
  status: z.enum(["ACTIVE", "DROPPED", "COMPLETED"]),
  reason: optionalTrimmedText(240),
});

export const labScheduleCreateSchema = z
  .object({
    batchId: uuidSchema.optional().nullable(),
    courseId: uuidSchema.optional().nullable(),
    academicSessionId: uuidSchema.optional(),
    dayOfWeek: z.coerce
      .number()
      .int("Choose a day of the week")
      .min(1, "Choose a day of the week")
      .max(7, "Choose a day of the week"),
    startTime: timeSchema,
    endTime: timeSchema,
    room: optionalTrimmedText(40),
    isActive: z.boolean().default(true),
  })
  .refine((value) => value.startTime < value.endTime, {
    message: "End time must be after the start time",
    path: ["endTime"],
  });

export const labScheduleUpdateSchema = z
  .object({
    batchId: uuidSchema.optional().nullable(),
    courseId: uuidSchema.optional().nullable(),
    academicSessionId: uuidSchema.optional(),
    dayOfWeek: z.coerce.number().int().min(1).max(7).optional(),
    startTime: timeSchema.optional(),
    endTime: timeSchema.optional(),
    room: patchTrimmedText(40),
    isActive: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" })
  .refine(
    (value) =>
      !value.startTime || !value.endTime || value.startTime < value.endTime,
    { message: "End time must be after the start time", path: ["endTime"] },
  );

// ---------------------------------------------------------------------------
// Announcements and settings
// ---------------------------------------------------------------------------

const announcementAudienceSchema = z.enum(["ALL", "ROLE", "DEPARTMENT", "LAB"]);
const announcementPrioritySchema = z.enum(["NORMAL", "IMPORTANT", "URGENT"]);
const roleSchema = z.enum(["SUPER_ADMIN", "TEACHER", "STUDENT"]);

export const announcementCreateSchema = z
  .object({
    title: requiredText(3, 160, "Title"),
    body: requiredText(3, 10_000, "Body"),
    audience: announcementAudienceSchema,
    role: roleSchema.optional().nullable(),
    departmentId: uuidSchema.optional().nullable(),
    labId: uuidSchema.optional().nullable(),
    priority: announcementPrioritySchema.default("NORMAL"),
    publishedAt: dateTimeStringSchema.optional(),
    expiresAt: dateTimeStringSchema.optional().nullable(),
  })
  .superRefine((value, context) => {
    if (value.audience === "ROLE" && !value.role) {
      context.addIssue({
        code: "custom",
        message: "Choose a role for role-targeted announcements",
        path: ["role"],
      });
    }
    if (value.audience === "DEPARTMENT" && !value.departmentId) {
      context.addIssue({
        code: "custom",
        message: "Choose a department for department-targeted announcements",
        path: ["departmentId"],
      });
    }
    if (value.audience === "LAB" && !value.labId) {
      context.addIssue({
        code: "custom",
        message: "Choose a lab for lab-targeted announcements",
        path: ["labId"],
      });
    }
    if (value.expiresAt && value.publishedAt && value.expiresAt <= value.publishedAt) {
      context.addIssue({
        code: "custom",
        message: "Expiry must be after the publish time",
        path: ["expiresAt"],
      });
    }
  });

export const announcementUpdateSchema = z
  .object({
    title: requiredText(3, 160, "Title").optional(),
    body: requiredText(3, 10_000, "Body").optional(),
    audience: announcementAudienceSchema.optional(),
    role: roleSchema.optional().nullable(),
    departmentId: uuidSchema.optional().nullable(),
    labId: uuidSchema.optional().nullable(),
    priority: announcementPrioritySchema.optional(),
    publishedAt: dateTimeStringSchema.optional(),
    expiresAt: dateTimeStringSchema.optional().nullable(),
  })
  .refine(atLeastOneField, { message: "Provide at least one field to update" });

export const settingsUpdateSchema = z.object({
  collegeName: requiredText(2, 120, "College name"),
  timezone: z
    .string()
    .trim()
    .min(1, "Timezone is required")
    .max(64)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
        return true;
      } catch {
        return false;
      }
    }, "Enter a valid IANA timezone, for example Asia/Kolkata"),
  activeSessionId: uuidSchema,
});

// ---------------------------------------------------------------------------
// Query, audit, and export filters
// ---------------------------------------------------------------------------

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const peopleListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  status: userStatusSchema.optional(),
  departmentId: uuidSchema.optional(),
  semesterId: uuidSchema.optional(),
  batchId: uuidSchema.optional(),
});

export const auditLogListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(80).optional(),
  actorId: uuidSchema.optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
});

export const labListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  status: labStatusSchema.optional(),
});

export const announcementListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  audience: announcementAudienceSchema.optional(),
});

export const idParamSchema = z.object({ id: uuidSchema });

export const labBatchLookupQuerySchema = z.object({ academicSessionId: uuidSchema });

export const exportPeopleQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: userStatusSchema.optional(),
  departmentId: uuidSchema.optional(),
  semesterId: uuidSchema.optional(),
  batchId: uuidSchema.optional(),
});

export const exportLabsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: labStatusSchema.optional(),
});

export function parseSearchParams<T>(
  schema: z.ZodType<T>,
  searchParams: URLSearchParams,
): T {
  const raw: Record<string, string> = {};
  searchParams.forEach((value, key) => {
    if (value.length > 0) raw[key] = value;
  });
  return schema.parse(raw);
}

export type DepartmentCreateInput = z.infer<typeof departmentCreateSchema>;
export type DepartmentUpdateInput = z.infer<typeof departmentUpdateSchema>;
export type AcademicSessionCreateInput = z.infer<typeof academicSessionCreateSchema>;
export type AcademicSessionUpdateInput = z.infer<typeof academicSessionUpdateSchema>;
export type SemesterCreateInput = z.infer<typeof semesterCreateSchema>;
export type SemesterUpdateInput = z.infer<typeof semesterUpdateSchema>;
export type BatchCreateInput = z.infer<typeof batchCreateSchema>;
export type BatchUpdateInput = z.infer<typeof batchUpdateSchema>;
export type CourseCreateInput = z.infer<typeof courseCreateSchema>;
export type CourseUpdateInput = z.infer<typeof courseUpdateSchema>;
export type StudentCreateInput = z.infer<typeof studentCreateSchema>;
export type StudentUpdateInput = z.infer<typeof studentUpdateSchema>;
export type TeacherCreateInput = z.infer<typeof teacherCreateSchema>;
export type TeacherUpdateInput = z.infer<typeof teacherUpdateSchema>;
export type UserStatusUpdateInput = z.infer<typeof userStatusUpdateSchema>;
export type LabCreateInput = z.infer<typeof labCreateSchema>;
export type LabUpdateInput = z.infer<typeof labUpdateSchema>;
export type LabTeacherAssignInput = z.infer<typeof labTeacherAssignSchema>;
export type LabBatchCreateInput = z.infer<typeof labBatchCreateSchema>;
export type LabEnrollmentCreateInput = z.infer<typeof labEnrollmentCreateSchema>;
export type LabEnrollmentUpdateInput = z.infer<typeof labEnrollmentUpdateSchema>;
export type LabScheduleCreateInput = z.infer<typeof labScheduleCreateSchema>;
export type LabScheduleUpdateInput = z.infer<typeof labScheduleUpdateSchema>;
export type AnnouncementCreateInput = z.infer<typeof announcementCreateSchema>;
export type AnnouncementUpdateInput = z.infer<typeof announcementUpdateSchema>;
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
export type PeopleListQuery = z.infer<typeof peopleListQuerySchema>;
export type AuditLogListQuery = z.infer<typeof auditLogListQuerySchema>;
export type LabListQuery = z.infer<typeof labListQuerySchema>;
export type AnnouncementListQuery = z.infer<typeof announcementListQuerySchema>;
export type ExportPeopleQuery = z.infer<typeof exportPeopleQuerySchema>;
export type ExportLabsQuery = z.infer<typeof exportLabsQuerySchema>;
