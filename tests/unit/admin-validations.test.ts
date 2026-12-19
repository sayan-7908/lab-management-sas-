import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  academicSessionCreateSchema,
  academicSessionUpdateSchema,
  announcementCreateSchema,
  announcementUpdateSchema,
  auditLogListQuerySchema,
  batchCreateSchema,
  courseCreateSchema,
  departmentCreateSchema,
  departmentUpdateSchema,
  labBatchCreateSchema,
  labCreateSchema,
  labEnrollmentUpdateSchema,
  labScheduleCreateSchema,
  labScheduleUpdateSchema,
  labUpdateSchema,
  parseSearchParams,
  peopleListQuerySchema,
  semesterCreateSchema,
  settingsUpdateSchema,
  studentCreateSchema,
  studentUpdateSchema,
  teacherCreateSchema,
} from "@/lib/validations/admin";

describe("reference data validation", () => {
  it("normalizes department codes and requires updates", () => {
    expect(
      departmentCreateSchema.parse({
        code: "  cse ",
        name: " Computer Science ",
      }),
    ).toEqual({
      code: "CSE",
      name: "Computer Science",
      shortName: null,
      isActive: true,
    });

    expect(
      departmentCreateSchema.safeParse({ code: "C", name: "X" }).success,
    ).toBe(false);
    expect(
      departmentCreateSchema.safeParse({
        code: "BAD CODE",
        name: "Computer Science",
      }).success,
    ).toBe(false);
    expect(() => departmentUpdateSchema.parse({})).toThrow();
    expect(departmentUpdateSchema.parse({ name: "Renamed" })).toEqual({
      name: "Renamed",
    });
  });

  it("validates academic session names and date ordering", () => {
    const valid = academicSessionCreateSchema.parse({
      name: "2026-2027",
      startDate: "2026-07-01",
      endDate: "2027-06-30",
    });
    expect(valid.isActive).toBe(false);

    expect(
      academicSessionCreateSchema.safeParse({
        name: "2026-2027",
        startDate: "2027-07-01",
        endDate: "2026-06-30",
      }).success,
    ).toBe(false);
    expect(
      academicSessionCreateSchema.safeParse({
        name: "2026/2027",
        startDate: "2026-07-01",
        endDate: "2027-06-30",
      }).success,
    ).toBe(false);
    expect(
      academicSessionUpdateSchema.safeParse({
        startDate: "2027-01-01",
        endDate: "2026-01-01",
      }).success,
    ).toBe(false);
    expect(academicSessionUpdateSchema.safeParse({}).success).toBe(false);
  });

  it("bounds semester numbers and coerces batch years", () => {
    expect(semesterCreateSchema.parse({ number: "8", label: "Semester 8" }).number).toBe(8);
    expect(semesterCreateSchema.safeParse({ number: 9, label: "Too high" }).success).toBe(false);
    expect(semesterCreateSchema.safeParse({ number: 0, label: "Too low" }).success).toBe(false);

    const departmentId = randomUUID();
    const batch = batchCreateSchema.parse({
      code: "2026-cse-a",
      name: "CSE Batch A",
      departmentId,
      admissionYear: "2026",
    });
    expect(batch.code).toBe("2026-CSE-A");
    expect(batch.admissionYear).toBe(2026);
    expect(batch.entrySessionId).toBeUndefined();
    expect(
      batchCreateSchema.safeParse({
        code: "2026-CSE-A",
        name: "CSE Batch A",
        departmentId,
        admissionYear: 1999,
      }).success,
    ).toBe(false);

    const course = courseCreateSchema.parse({
      code: "cs101",
      name: "Programming Fundamentals",
      departmentId,
      credits: "4",
    });
    expect(course.code).toBe("CS101");
    expect(course.credits).toBe(4);
    expect(course.isActive).toBe(true);
    expect(
      courseCreateSchema.safeParse({
        code: "CS101",
        name: "Programming Fundamentals",
        departmentId,
        credits: 31,
      }).success,
    ).toBe(false);
  });
});

describe("people validation", () => {
  it("normalizes student emails and IDs", () => {
    const departmentId = randomUUID();
    const semesterId = randomUUID();
    const student = studentCreateSchema.parse({
      name: "  Aarav Mehta ",
      email: " AARAV@Example.COM ",
      phone: "  ",
      studentId: " stu-2026-0001 ",
      departmentId,
      currentSemesterId: semesterId,
      admissionYear: "2026",
    });
    expect(student).toMatchObject({
      name: "Aarav Mehta",
      email: "aarav@example.com",
      phone: null,
      studentId: "STU-2026-0001",
      admissionYear: 2026,
      status: "ACTIVE",
      rollNumber: null,
    });
    expect(studentUpdateSchema.parse({ name: "Renamed Student" })).toEqual({
      name: "Renamed Student",
    });
    expect(studentUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      studentCreateSchema.safeParse({
        name: "X",
        email: "not-an-email",
        departmentId,
        currentSemesterId: semesterId,
        admissionYear: 2026,
      }).success,
    ).toBe(false);
  });

  it("validates teacher accounts and dates", () => {
    const departmentId = randomUUID();
    const teacher = teacherCreateSchema.parse({
      name: "Dr. Ananya Sharma",
      email: "ANANYA@Example.com",
      teacherId: " tch-0002 ",
      departmentId,
      joiningDate: "2026-07-15",
      status: "INACTIVE",
    });
    expect(teacher.teacherId).toBe("TCH-0002");
    expect(teacher.email).toBe("ananya@example.com");
    expect(teacher.joiningDate).toBe("2026-07-15");
    expect(
      teacherCreateSchema.safeParse({
        name: "Dr. Ananya Sharma",
        email: "ananya@example.com",
        departmentId,
        joiningDate: "15-07-2026",
      }).success,
    ).toBe(false);
  });
});

describe("lab validation", () => {
  it("validates lab creation, updates, and assignment payloads", () => {
    const lab = labCreateSchema.parse({
      code: " lab-prog-1 ",
      name: "Programming Lab I",
      roomNumber: "A-204",
      capacity: "40",
    });
    expect(lab).toMatchObject({
      code: "LAB-PROG-1",
      capacity: 40,
      status: "DRAFT",
      description: null,
    });
    expect(lab.teacherId).toBeUndefined();
    expect(
      labCreateSchema.safeParse({
        code: "LAB-1",
        name: "Lab",
        roomNumber: "A-1",
        capacity: 0,
      }).success,
    ).toBe(false);
    expect(
      labCreateSchema.safeParse({
        code: "LAB-1",
        name: "Lab",
        roomNumber: "A-1",
        capacity: 10,
        status: "ARCHIVED",
      }).success,
    ).toBe(false);
    expect(labUpdateSchema.safeParse({ status: "ARCHIVED" }).success).toBe(true);
    expect(labUpdateSchema.parse({ name: "Renamed Lab" })).toEqual({
      name: "Renamed Lab",
    });
    expect(labUpdateSchema.parse({ description: "" })).toEqual({
      description: null,
    });
    expect(labUpdateSchema.safeParse({}).success).toBe(false);

    const batch = labBatchCreateSchema.parse({
      batchId: randomUUID(),
      enrollStudents: undefined,
    });
    expect(batch.enrollStudents).toBe(true);
    expect(labEnrollmentUpdateSchema.safeParse({ status: "DROPPED" }).success).toBe(true);
    expect(labEnrollmentUpdateSchema.safeParse({ status: "PAUSED" }).success).toBe(false);
  });

  it("validates schedule times, ordering, and updates", () => {
    const schedule = labScheduleCreateSchema.parse({
      dayOfWeek: "1",
      startTime: "09:00",
      endTime: "11:00",
    });
    expect(schedule).toMatchObject({
      dayOfWeek: 1,
      startTime: "09:00",
      endTime: "11:00",
      isActive: true,
    });
    expect(schedule.batchId).toBeUndefined();
    expect(schedule.courseId).toBeUndefined();
    expect(
      labScheduleCreateSchema.safeParse({
        dayOfWeek: 1,
        startTime: "11:00",
        endTime: "09:00",
      }).success,
    ).toBe(false);
    expect(
      labScheduleCreateSchema.safeParse({
        dayOfWeek: 1,
        startTime: "9:00",
        endTime: "11:00",
      }).success,
    ).toBe(false);
    expect(labScheduleUpdateSchema.safeParse({ room: "B-101" }).success).toBe(true);
    expect(labScheduleUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      labScheduleUpdateSchema.safeParse({
        startTime: "12:00",
        endTime: "10:00",
      }).success,
    ).toBe(false);
  });
});

describe("settings and announcement validation", () => {
  it("validates settings and IANA timezones", () => {
    const sessionId = randomUUID();
    expect(
      settingsUpdateSchema.parse({
        collegeName: "Demo College",
        timezone: " Asia/Kolkata ",
        activeSessionId: sessionId,
      }).timezone,
    ).toBe("Asia/Kolkata");
    expect(
      settingsUpdateSchema.safeParse({
        collegeName: "Demo College",
        timezone: "Mars/Olympus",
        activeSessionId: sessionId,
      }).success,
    ).toBe(false);
    expect(
      settingsUpdateSchema.safeParse({
        collegeName: "Demo College",
        timezone: "Asia/Kolkata",
        activeSessionId: "not-a-uuid",
      }).success,
    ).toBe(false);
  });

  it("enforces audience targets and expiry ordering", () => {
    const base = {
      title: "Lab update",
      body: "Lab timings changed.",
      audience: "ALL" as const,
    };
    expect(announcementCreateSchema.parse(base).priority).toBe("NORMAL");

    expect(
      announcementCreateSchema.safeParse({ ...base, audience: "ROLE" }).success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        audience: "ROLE",
        role: "STUDENT",
      }).success,
    ).toBe(true);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        audience: "DEPARTMENT",
      }).success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        audience: "DEPARTMENT",
        departmentId: randomUUID(),
      }).success,
    ).toBe(true);
    expect(
      announcementCreateSchema.safeParse({ ...base, audience: "LAB" }).success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        audience: "LAB",
        labId: randomUUID(),
      }).success,
    ).toBe(true);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        publishedAt: "2026-12-20T10:00:00.000Z",
        expiresAt: "2026-12-19T10:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        publishedAt: "not-a-date",
      }).success,
    ).toBe(false);
    expect(announcementUpdateSchema.safeParse({}).success).toBe(false);
    expect(announcementUpdateSchema.safeParse({ expiresAt: null }).success).toBe(true);
  });
});

describe("query schemas", () => {
  it("applies pagination defaults and clamps page size", () => {
    expect(peopleListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(peopleListQuerySchema.parse({ page: "2", pageSize: "100" })).toEqual({
      page: 2,
      pageSize: 100,
    });
    expect(peopleListQuerySchema.safeParse({ pageSize: "101" }).success).toBe(false);
    expect(peopleListQuerySchema.safeParse({ page: "0" }).success).toBe(false);
  });

  it("validates audit filters and parses search params", () => {
    expect(
      auditLogListQuerySchema.safeParse({
        from: "2026-01-01",
        to: "2026-12-31",
      }).success,
    ).toBe(true);
    expect(
      auditLogListQuerySchema.safeParse({ from: "01/01/2026" }).success,
    ).toBe(false);

    const params = new URLSearchParams({
      q: " Aarav ",
      status: "ACTIVE",
      departmentId: "",
      page: "2",
    });
    expect(parseSearchParams(peopleListQuerySchema, params)).toEqual({
      q: "Aarav",
      status: "ACTIVE",
      page: 2,
      pageSize: 20,
    });
  });
});
