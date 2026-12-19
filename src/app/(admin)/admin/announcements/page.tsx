import type { Metadata } from "next";
import { AnnouncementManager } from "@/components/admin/announcement-manager";
import {
  FilterBar,
  FilterField,
  Pagination,
} from "@/components/admin/list-controls";
import { PageHeader } from "@/components/shared/page-header";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { parseQueryParams } from "@/lib/query";
import { announcementListQuerySchema } from "@/lib/validations/admin";
import { requireRole } from "@/server/auth/session";
import {
  getAnnouncementOptions,
  listAnnouncements,
} from "@/server/services/admin/engagement";

export const metadata: Metadata = {
  title: "Announcements",
};

export default async function AdminAnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(
    announcementListQuerySchema,
    await searchParams,
  );
  const [result, options] = await Promise.all([
    listAnnouncements(query),
    getAnnouncementOptions(),
  ]);

  const filters = { q: query.q, audience: query.audience };

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Publish targeted notices for everyone, a role, a department, or a lab."
      />

      <FilterBar basePath="/admin/announcements">
        <FilterField label="Search" className="min-w-48 flex-[2]">
          <Input
            type="search"
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Title or message"
          />
        </FilterField>
        <FilterField label="Audience">
          <Select name="audience" defaultValue={query.audience ?? ""}>
            <option value="">All audiences</option>
            <option value="ALL">Everyone</option>
            <option value="ROLE">Role</option>
            <option value="DEPARTMENT">Department</option>
            <option value="LAB">Lab</option>
          </Select>
        </FilterField>
      </FilterBar>

      <div className="mt-6">
        <AnnouncementManager
          announcements={result.items.map((announcement) => ({
            id: announcement.id,
            title: announcement.title,
            body: announcement.body,
            audience: announcement.audience,
            role: announcement.role,
            departmentId: announcement.departmentId,
            labId: announcement.labId,
            priority: announcement.priority as "NORMAL" | "IMPORTANT" | "URGENT",
            publishedAt: announcement.publishedAt.toISOString(),
            expiresAt: announcement.expiresAt?.toISOString() ?? null,
            createdBy: announcement.createdBy,
            department: announcement.department,
            lab: announcement.lab,
          }))}
          options={options}
        />
        <div className="mt-4">
          <Pagination
            basePath="/admin/announcements"
            meta={result.meta}
            filters={filters}
          />
        </div>
      </div>
    </>
  );
}
