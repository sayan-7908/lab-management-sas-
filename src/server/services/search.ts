import type { Prisma, Role } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import {
  listTargetedPublishedAssignments,
  resolveStudentAccess,
} from "@/server/services/student/access";
import { requireTeacherLabScope } from "@/server/services/teaching/shared";

export interface SearchResultItem {
  id: string;
  title: string;
  subtitle: string;
  href: string;
}

export interface SearchResultGroup {
  key: string;
  label: string;
  items: SearchResultItem[];
}

export interface GlobalSearchResult {
  query: string;
  role: Role;
  groups: SearchResultGroup[];
  total: number;
}

function contains(value: string): { contains: string; mode: "insensitive" } {
  return { contains: value, mode: "insensitive" };
}

function announcementSearchWhere(
  q: string,
  audience?: Prisma.AnnouncementWhereInput[],
): Prisma.AnnouncementWhereInput {
  const now = new Date();
  return {
    publishedAt: { lte: now },
    AND: [
      ...(audience !== undefined
        ? [
            {
              OR:
                audience.length > 0
                  ? audience
                  : [{ id: { in: [] as string[] } }],
            },
          ]
        : []),
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      { OR: [{ title: contains(q) }, { body: contains(q) }] },
    ],
  };
}

async function searchAdmin(
  q: string,
  limit: number,
): Promise<SearchResultGroup[]> {
  const [students, teachers, departments, labs, assignments, problems, announcements] =
    await Promise.all([
      prisma.student.findMany({
        where: {
          user: { deletedAt: null },
          OR: [
            { studentId: contains(q) },
            { rollNumber: contains(q) },
            { user: { name: contains(q) } },
            { user: { email: contains(q) } },
          ],
        },
        orderBy: { studentId: "asc" },
        take: limit,
        select: {
          id: true,
          studentId: true,
          rollNumber: true,
          user: { select: { name: true } },
          department: { select: { code: true } },
        },
      }),
      prisma.teacher.findMany({
        where: {
          user: { deletedAt: null },
          OR: [
            { teacherId: contains(q) },
            { user: { name: contains(q) } },
            { user: { email: contains(q) } },
          ],
        },
        orderBy: { teacherId: "asc" },
        take: limit,
        select: {
          id: true,
          teacherId: true,
          user: { select: { name: true } },
          department: { select: { code: true } },
        },
      }),
      prisma.department.findMany({
        where: {
          OR: [{ code: contains(q) }, { name: contains(q) }],
        },
        orderBy: { code: "asc" },
        take: limit,
        select: { id: true, code: true, name: true },
      }),
      prisma.lab.findMany({
        where: {
          OR: [{ code: contains(q) }, { name: contains(q) }],
        },
        orderBy: { code: "asc" },
        take: limit,
        select: { id: true, code: true, name: true, status: true },
      }),
      prisma.assignment.findMany({
        where: {
          OR: [{ title: contains(q) }, { description: contains(q) }],
        },
        orderBy: [{ dueAt: "desc" }],
        take: limit,
        select: {
          id: true,
          title: true,
          status: true,
          lab: { select: { code: true, name: true } },
        },
      }),
      prisma.problem.findMany({
        where: {
          OR: [
            { title: contains(q) },
            { slug: contains(q) },
            { description: contains(q) },
          ],
        },
        orderBy: { title: "asc" },
        take: limit,
        select: {
          id: true,
          title: true,
          slug: true,
          difficulty: true,
          status: true,
        },
      }),
      prisma.announcement.findMany({
        where: announcementSearchWhere(q),
        orderBy: [{ publishedAt: "desc" }],
        take: limit,
        select: { id: true, title: true, priority: true, publishedAt: true },
      }),
    ]);

  return [
    {
      key: "students",
      label: "Students",
      items: students.map((student) => ({
        id: student.id,
        title: student.user.name,
        subtitle: [
          student.studentId,
          student.rollNumber ? `Roll ${student.rollNumber}` : null,
          student.department.code,
        ]
          .filter(Boolean)
          .join(" - "),
        href: `/admin/students/${student.id}`,
      })),
    },
    {
      key: "teachers",
      label: "Teachers",
      items: teachers.map((teacher) => ({
        id: teacher.id,
        title: teacher.user.name,
        subtitle: `${teacher.teacherId} - ${teacher.department.code}`,
        href: `/admin/teachers/${teacher.id}`,
      })),
    },
    {
      key: "departments",
      label: "Departments",
      items: departments.map((department) => ({
        id: department.id,
        title: department.name,
        subtitle: department.code,
        href: `/admin/departments?q=${encodeURIComponent(department.code)}`,
      })),
    },
    {
      key: "labs",
      label: "Labs",
      items: labs.map((lab) => ({
        id: lab.id,
        title: lab.name,
        subtitle: `${lab.code} - ${lab.status}`,
        href: `/admin/labs/${lab.id}`,
      })),
    },
    {
      key: "assignments",
      label: "Assignments",
      items: assignments.map((assignment) => ({
        id: assignment.id,
        title: assignment.title,
        subtitle: `${assignment.lab.code} - ${assignment.status}`,
        href: `/admin/assignments/${assignment.id}`,
      })),
    },
    {
      key: "problems",
      label: "Problems",
      items: problems.map((problem) => ({
        id: problem.id,
        title: problem.title,
        subtitle: `${problem.difficulty} - ${problem.status} - ${problem.slug}`,
        href: `/admin/problems/${problem.id}`,
      })),
    },
    {
      key: "announcements",
      label: "Announcements",
      items: announcements.map((announcement) => ({
        id: announcement.id,
        title: announcement.title,
        subtitle: `${announcement.priority} - published ${announcement.publishedAt.toISOString().slice(0, 10)}`,
        href: `/admin/announcements?q=${encodeURIComponent(announcement.title)}`,
      })),
    },
  ];
}

async function searchTeacher(
  userId: string,
  q: string,
  limit: number,
): Promise<SearchResultGroup[]> {
  const scope = await requireTeacherLabScope(userId);
  const labId = scope.lab.id;
  const teacher = await prisma.teacher.findUnique({
    where: { userId },
    select: { departmentId: true },
  });
  const [students, assignments, problems, announcements] = await Promise.all([
    prisma.student.findMany({
        where: {
          user: { deletedAt: null },
          enrollments: { some: { labId, status: "ACTIVE" } },
          OR: [
            { studentId: contains(q) },
            { rollNumber: contains(q) },
            { user: { name: contains(q) } },
            { user: { email: contains(q) } },
          ],
        },
        orderBy: { studentId: "asc" },
        take: limit,
        select: {
          id: true,
          studentId: true,
          rollNumber: true,
          user: { select: { name: true } },
          department: { select: { code: true } },
        },
      }),
      prisma.assignment.findMany({
        where: {
          labId,
          OR: [{ title: contains(q) }, { description: contains(q) }],
        },
        orderBy: [{ dueAt: "desc" }],
        take: limit,
        select: { id: true, title: true, status: true, dueAt: true },
      }),
      prisma.problem.findMany({
        where: {
          labId,
          OR: [
            { title: contains(q) },
            { slug: contains(q) },
            { description: contains(q) },
          ],
        },
        orderBy: { title: "asc" },
        take: limit,
        select: {
          id: true,
          title: true,
          slug: true,
          difficulty: true,
          status: true,
        },
      }),
      prisma.announcement.findMany({
        where: announcementSearchWhere(q, [
          { audience: "ALL" },
          { audience: "ROLE", role: "TEACHER" },
          ...(teacher
            ? [
                {
                  audience: "DEPARTMENT" as const,
                  departmentId: teacher.departmentId,
                },
              ]
            : []),
          { audience: "LAB", labId },
        ]),
        orderBy: [{ publishedAt: "desc" }],
        take: limit,
        select: {
          id: true,
          title: true,
          body: true,
          priority: true,
          publishedAt: true,
          expiresAt: true,
        },
      }),
    ]);
  return [
    {
      key: "students",
      label: "Students in my lab",
      items: students.map((student) => ({
        id: student.id,
        title: student.user.name,
        subtitle: [
          student.studentId,
          student.rollNumber ? `Roll ${student.rollNumber}` : null,
          student.department.code,
        ]
          .filter(Boolean)
          .join(" - "),
        href: `/teacher/students/${student.id}`,
      })),
    },
    {
      key: "assignments",
      label: "Assignments in my lab",
      items: assignments.map((assignment) => ({
        id: assignment.id,
        title: assignment.title,
        subtitle: `${assignment.status} - due ${assignment.dueAt.toISOString().slice(0, 10)}`,
        href: `/teacher/assignments/${assignment.id}`,
      })),
    },
    {
      key: "problems",
      label: "Problems in my lab",
      items: problems.map((problem) => ({
        id: problem.id,
        title: problem.title,
        subtitle: `${problem.difficulty} - ${problem.status} - ${problem.slug}`,
        href: `/teacher/problems/${problem.id}`,
      })),
    },
    {
      key: "announcements",
      label: "Announcements",
      items: announcements.map((announcement) => ({
        id: announcement.id,
        title: announcement.title,
        subtitle: `${announcement.priority} - published ${announcement.publishedAt.toISOString().slice(0, 10)}`,
        href: "/notifications",
      })),
    },
  ];
}

async function searchStudent(
  userId: string,
  q: string,
  limit: number,
): Promise<SearchResultGroup[]> {
  const access = await resolveStudentAccess(userId);
  const targetedAssignments = await listTargetedPublishedAssignments(access);
  const assignmentProblemIds = [
    ...new Set(
      targetedAssignments.flatMap((assignment) =>
        assignment.questions.map((question) => question.problemId),
      ),
    ),
  ];
  const labIds = [...new Set(access.enrollments.map((entry) => entry.labId))];
  const lower = q.toLowerCase();
  const matchingAssignments = targetedAssignments
    .filter(
      (assignment) =>
        assignment.title.toLowerCase().includes(lower) ||
        assignment.description.toLowerCase().includes(lower),
    )
    .slice(0, limit);

  const problemWhere: Prisma.ProblemWhereInput = {
    status: "PUBLISHED",
    ...(assignmentProblemIds.length > 0
      ? {
          OR: [
            { visibility: "PUBLIC" },
            { id: { in: assignmentProblemIds } },
          ],
        }
      : { visibility: "PUBLIC" }),
    AND: [
      {
        OR: [
          { title: contains(q) },
          { slug: contains(q) },
          { description: contains(q) },
        ],
      },
    ],
  };

  const [problems, labs, announcements] = await Promise.all([
    prisma.problem.findMany({
      where: problemWhere,
      orderBy: { title: "asc" },
      take: limit,
      select: {
        id: true,
        title: true,
        slug: true,
        difficulty: true,
        visibility: true,
      },
    }),
    labIds.length > 0
      ? prisma.lab.findMany({
          where: {
            id: { in: labIds },
            OR: [{ code: contains(q) }, { name: contains(q) }],
          },
          orderBy: { code: "asc" },
          take: limit,
          select: { id: true, code: true, name: true },
        })
      : Promise.resolve([]),
    prisma.announcement.findMany({
      where: announcementSearchWhere(q, [
        { audience: "ALL" },
        { audience: "ROLE", role: "STUDENT" },
        { audience: "DEPARTMENT", departmentId: access.student.department.id },
        ...(labIds.length > 0
          ? [{ audience: "LAB" as const, labId: { in: labIds } }]
          : []),
      ]),
      orderBy: [{ publishedAt: "desc" }],
      take: limit,
      select: {
        id: true,
        title: true,
        body: true,
        priority: true,
        publishedAt: true,
      },
    }),
  ]);

  return [
    {
      key: "assignments",
      label: "My assignments",
      items: matchingAssignments.map((assignment) => ({
        id: assignment.id,
        title: assignment.title,
        subtitle: `Due ${assignment.dueAt.toISOString().slice(0, 10)}`,
        href: `/student/assignments/${assignment.id}`,
      })),
    },
    {
      key: "problems",
      label: "Problems",
      items: problems.map((problem) => ({
        id: problem.id,
        title: problem.title,
        subtitle: `${problem.difficulty} - ${problem.visibility} - ${problem.slug}`,
        href: `/student/problems/${problem.slug}`,
      })),
    },
    {
      key: "labs",
      label: "My labs",
      items: labs.map((lab) => ({
        id: lab.id,
        title: lab.name,
        subtitle: lab.code,
        href: "/student/labs",
      })),
    },
    {
      key: "announcements",
      label: "Announcements",
      items: announcements.map((announcement) => ({
        id: announcement.id,
        title: announcement.title,
        subtitle: `${announcement.priority} - published ${announcement.publishedAt.toISOString().slice(0, 10)}`,
        href: "/notifications",
      })),
    },
  ];
}

/**
 * Role-scoped global search. Every branch queries only resources the signed-in
 * role is allowed to read; out-of-scope students, labs, assignments, problems,
 * and announcements never leave PostgreSQL. Hidden tests are never selected.
 */
export async function globalSearch(
  userId: string,
  role: Role,
  q: string,
  limit = 5,
): Promise<GlobalSearchResult> {
  const query = q.trim();
  const groups =
    role === "SUPER_ADMIN"
      ? await searchAdmin(query, limit)
      : role === "TEACHER"
        ? await searchTeacher(userId, query, limit)
        : await searchStudent(userId, query, limit);
  const nonEmpty = groups.filter((group) => group.items.length > 0);
  return {
    query,
    role,
    groups: nonEmpty,
    total: nonEmpty.reduce((sum, group) => sum + group.items.length, 0),
  };
}
