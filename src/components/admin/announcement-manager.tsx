"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Megaphone, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionButton } from "@/components/admin/confirm-action-button";
import { FormActions, FormField } from "@/components/admin/form-field";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import {
  formatAnnouncementAudience,
  formatAnnouncementPriority,
  formatDateTime,
  formatRoleLabel,
} from "@/lib/format";
import type { AppRole } from "@/lib/auth/roles";

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: "ALL" | "ROLE" | "DEPARTMENT" | "LAB";
  role: AppRole | null;
  departmentId: string | null;
  labId: string | null;
  priority: "NORMAL" | "IMPORTANT" | "URGENT";
  publishedAt: string;
  expiresAt: string | null;
  createdBy: { id: string; name: string; email: string };
  department: { id: string; code: string; name: string } | null;
  lab: { id: string; code: string; name: string } | null;
}

export interface AnnouncementTargetOptions {
  departments: Array<{ id: string; code: string; name: string }>;
  labs: Array<{ id: string; code: string; name: string; status: string }>;
}

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function statusFor(announcement: AnnouncementRow) {
  const now = Date.now();
  const published = new Date(announcement.publishedAt).getTime();
  if (published > now) return { label: "Scheduled", variant: "info" as const };
  if (
    announcement.expiresAt &&
    new Date(announcement.expiresAt).getTime() <= now
  ) {
    return { label: "Expired", variant: "muted" as const };
  }
  return { label: "Published", variant: "success" as const };
}

function priorityVariant(priority: AnnouncementRow["priority"]) {
  if (priority === "URGENT") return "destructive" as const;
  if (priority === "IMPORTANT") return "warning" as const;
  return "muted" as const;
}

function targetLabel(
  announcement: AnnouncementRow,
  options: AnnouncementTargetOptions,
): string {
  if (announcement.audience === "ROLE" && announcement.role) {
    return formatRoleLabel(announcement.role);
  }
  if (announcement.audience === "DEPARTMENT") {
    if (announcement.department) {
      return `${announcement.department.code} — ${announcement.department.name}`;
    }
    const found = options.departments.find(
      (department) => department.id === announcement.departmentId,
    );
    return found ? `${found.code} — ${found.name}` : "Department";
  }
  if (announcement.audience === "LAB") {
    if (announcement.lab) {
      return `${announcement.lab.code} — ${announcement.lab.name}`;
    }
    const found = options.labs.find(
      (lab) => lab.id === announcement.labId,
    );
    return found ? `${found.code} — ${found.name}` : "Lab";
  }
  return "Everyone";
}

interface FormState {
  title: string;
  body: string;
  audience: AnnouncementRow["audience"];
  role: AppRole;
  departmentId: string;
  labId: string;
  priority: AnnouncementRow["priority"];
  publishedAt: string;
  expiresAt: string;
}

const EMPTY_FORM: FormState = {
  title: "",
  body: "",
  audience: "ALL",
  role: "STUDENT",
  departmentId: "",
  labId: "",
  priority: "NORMAL",
  publishedAt: "",
  expiresAt: "",
};

export function AnnouncementManager({
  announcements,
  options,
}: {
  announcements: AnnouncementRow[];
  options: AnnouncementTargetOptions;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<FormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  };

  const startEdit = (announcement: AnnouncementRow) => {
    setEditingId(announcement.id);
    setForm({
      title: announcement.title,
      body: announcement.body,
      audience: announcement.audience,
      role: announcement.role ?? "STUDENT",
      departmentId: announcement.departmentId ?? "",
      labId: announcement.labId ?? "",
      priority: announcement.priority,
      publishedAt: toLocalDateTimeInput(announcement.publishedAt),
      expiresAt: toLocalDateTimeInput(announcement.expiresAt),
    });
    setFormError(null);
  };

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    const publishedAtIso = form.publishedAt
      ? new Date(form.publishedAt).toISOString()
      : undefined;
    const expiresAtIso = form.expiresAt
      ? new Date(form.expiresAt).toISOString()
      : null;
    const targets = {
      role: form.audience === "ROLE" ? form.role : null,
      departmentId:
        form.audience === "DEPARTMENT" ? form.departmentId || null : null,
      labId: form.audience === "LAB" ? form.labId || null : null,
    };
    try {
      if (editingId) {
        await adminApiRequest(`/api/v1/admin/announcements/${editingId}`, {
          method: "PATCH",
          body: {
            title: form.title,
            body: form.body,
            audience: form.audience,
            ...targets,
            priority: form.priority,
            ...(publishedAtIso ? { publishedAt: publishedAtIso } : {}),
            expiresAt: expiresAtIso,
          },
        });
        toast.success("Announcement updated.");
      } else {
        await adminApiRequest("/api/v1/admin/announcements", {
          method: "POST",
          body: {
            title: form.title,
            body: form.body,
            audience: form.audience,
            ...targets,
            priority: form.priority,
            ...(publishedAtIso ? { publishedAt: publishedAtIso } : {}),
            expiresAt: expiresAtIso,
          },
        });
        toast.success("Announcement created.");
      }
      resetForm();
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0 space-y-4">
        {announcements.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title="No announcements found"
            description="Create an announcement for everyone, a role, a department, or a specific lab."
          />
        ) : (
          <TableShell>
            <TableHead
              columns={[
                "Announcement",
                "Audience",
                "Priority",
                "Status",
                "Published",
                "Actions",
              ]}
            />
            <tbody className="divide-y">
              {announcements.map((announcement) => {
                const status = statusFor(announcement);
                return (
                  <tr key={announcement.id} className="align-top">
                    <td className="max-w-md px-4 py-3">
                      <p className="font-medium text-foreground">
                        {announcement.title}
                      </p>
                      <p className="mt-1 line-clamp-2 text-xs whitespace-pre-line text-muted-foreground">
                        {announcement.body}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        By {announcement.createdBy.name}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <Badge variant="outline">
                        {formatAnnouncementAudience(announcement.audience)}
                      </Badge>
                      <p className="mt-1 text-muted-foreground">
                        {targetLabel(announcement, options)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={priorityVariant(announcement.priority)}>
                        {formatAnnouncementPriority(announcement.priority)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(announcement.publishedAt)}
                      <p className="mt-0.5">
                        {announcement.expiresAt
                          ? `Expires ${formatDateTime(announcement.expiresAt)}`
                          : "No expiry"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => startEdit(announcement)}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <ConfirmActionButton
                          endpoint={`/api/v1/admin/announcements/${announcement.id}`}
                          label="Delete"
                          variant="ghost"
                          confirmLabel="Delete this announcement?"
                          successMessage="Announcement deleted."
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        )}
      </div>

      <Card className="h-fit xl:sticky xl:top-24">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {editingId ? (
              <Pencil className="size-4 text-primary" />
            ) : (
              <Plus className="size-4 text-primary" />
            )}
            {editingId ? "Edit announcement" : "New announcement"}
          </CardTitle>
          <CardDescription>
            Notifications are not fanned out yet; announcements are stored and
            ready for later phases.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <FormField label="Title" htmlFor="announcement-title" required>
              <Input
                id="announcement-title"
                value={form.title}
                onChange={(event) => update("title", event.target.value)}
                required
                maxLength={160}
                placeholder="Lab timings updated"
              />
            </FormField>
            <FormField label="Message" htmlFor="announcement-body" required>
              <Textarea
                id="announcement-body"
                value={form.body}
                onChange={(event) => update("body", event.target.value)}
                required
                maxLength={10_000}
                rows={4}
                placeholder="Write the announcement details."
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Audience" htmlFor="announcement-audience" required>
                <Select
                  id="announcement-audience"
                  value={form.audience}
                  onChange={(event) =>
                    update(
                      "audience",
                      event.target.value as AnnouncementRow["audience"],
                    )
                  }
                >
                  <option value="ALL">Everyone</option>
                  <option value="ROLE">Role</option>
                  <option value="DEPARTMENT">Department</option>
                  <option value="LAB">Lab</option>
                </Select>
              </FormField>
              <FormField label="Priority" htmlFor="announcement-priority">
                <Select
                  id="announcement-priority"
                  value={form.priority}
                  onChange={(event) =>
                    update(
                      "priority",
                      event.target.value as AnnouncementRow["priority"],
                    )
                  }
                >
                  <option value="NORMAL">Normal</option>
                  <option value="IMPORTANT">Important</option>
                  <option value="URGENT">Urgent</option>
                </Select>
              </FormField>
            </div>

            {form.audience === "ROLE" && (
              <FormField label="Role" htmlFor="announcement-role" required>
                <Select
                  id="announcement-role"
                  value={form.role}
                  onChange={(event) =>
                    update("role", event.target.value as AppRole)
                  }
                >
                  <option value="STUDENT">Students</option>
                  <option value="TEACHER">Teachers</option>
                  <option value="SUPER_ADMIN">Super admins</option>
                </Select>
              </FormField>
            )}

            {form.audience === "DEPARTMENT" && (
              <FormField
                label="Department"
                htmlFor="announcement-department"
                required
              >
                <Select
                  id="announcement-department"
                  value={form.departmentId}
                  onChange={(event) => update("departmentId", event.target.value)}
                  required
                >
                  <option value="" disabled>
                    Select a department
                  </option>
                  {options.departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.code} — {department.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            {form.audience === "LAB" && (
              <FormField label="Lab" htmlFor="announcement-lab" required>
                <Select
                  id="announcement-lab"
                  value={form.labId}
                  onChange={(event) => update("labId", event.target.value)}
                  required
                >
                  <option value="" disabled>
                    Select a lab
                  </option>
                  {options.labs.map((lab) => (
                    <option key={lab.id} value={lab.id}>
                      {lab.code} — {lab.name}
                      {lab.status === "ARCHIVED" ? " (archived)" : ""}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Publish at"
                htmlFor="announcement-published"
                hint={
                  editingId
                    ? "Leave as-is to keep the current publish time."
                    : "Leave blank to publish now."
                }
              >
                <Input
                  id="announcement-published"
                  type="datetime-local"
                  value={form.publishedAt}
                  onChange={(event) => update("publishedAt", event.target.value)}
                />
              </FormField>
              <FormField
                label="Expires at"
                htmlFor="announcement-expires"
                hint="Optional. Leave blank for no expiry."
              >
                <Input
                  id="announcement-expires"
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(event) => update("expiresAt", event.target.value)}
                />
              </FormField>
            </div>

            <FormActions
              submitting={submitting}
              submitLabel={editingId ? "Save changes" : "Create announcement"}
              onCancel={editingId ? resetForm : undefined}
            />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
