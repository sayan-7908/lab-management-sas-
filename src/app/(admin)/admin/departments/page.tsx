import type { Metadata } from "next";
import { DepartmentManager } from "@/components/admin/department-manager";
import { PageHeader } from "@/components/shared/page-header";
import { requireRole } from "@/server/auth/session";
import { listDepartments } from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Departments",
};

export default async function DepartmentsPage() {
  await requireRole("SUPER_ADMIN");
  const departments = await listDepartments();

  return (
    <>
      <PageHeader
        title="Departments"
        description="Manage the academic departments used across batches, courses, student and teacher profiles, and announcements."
      />
      <DepartmentManager
        departments={departments.map((department) => ({
          id: department.id,
          code: department.code,
          name: department.name,
          shortName: department.shortName,
          isActive: department.isActive,
          counts: {
            students: department._count.students,
            teachers: department._count.teachers,
            batches: department._count.batches,
            courses: department._count.courses,
          },
        }))}
      />
    </>
  );
}
