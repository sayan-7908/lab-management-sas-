"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Building2, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionButton } from "@/components/admin/confirm-action-button";
import { FormActions, FormField } from "@/components/admin/form-field";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

export interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  shortName: string | null;
  isActive: boolean;
  counts: {
    students: number;
    teachers: number;
    batches: number;
    courses: number;
  };
}

export function DepartmentManager({
  departments,
}: {
  departments: DepartmentRow[];
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<DepartmentRow | null>(null);
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const resetForm = () => {
    setEditing(null);
    setFormError(null);
    setFormKey((value) => value + 1);
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload = {
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      shortName: String(data.get("shortName") ?? "").trim() || null,
      isActive: data.get("isActive") === "on",
    };

    setSubmitting(true);
    setFormError(null);
    try {
      if (editing) {
        await adminApiRequest(`/api/v1/admin/departments/${editing.id}`, {
          method: "PATCH",
          body: payload,
        });
        toast.success("Department updated.");
      } else {
        await adminApiRequest("/api/v1/admin/departments", {
          method: "POST",
          body: payload,
        });
        toast.success("Department created.");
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
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        {departments.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No departments yet"
            description="Create the first academic department using the form. Departments can be deactivated and reactivated at any time."
          />
        ) : (
          <TableShell>
            <TableHead
              columns={[
                "Department",
                "Short name",
                "Status",
                "People",
                "Batches / Courses",
                "Actions",
              ]}
            />
            <tbody className="divide-y">
              {departments.map((department) => (
                <tr key={department.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono">
                        {department.code}
                      </Badge>
                      <span className="font-medium text-foreground">
                        {department.name}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {department.shortName ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      status={department.isActive ? "ACTIVE" : "INACTIVE"}
                    />
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {department.counts.students} students ·{" "}
                    {department.counts.teachers} teachers
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {department.counts.batches} batches ·{" "}
                    {department.counts.courses} courses
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditing(department);
                          setFormError(null);
                          setFormKey((value) => value + 1);
                        }}
                      >
                        <Pencil className="size-3.5" />
                        Edit
                      </Button>
                      <ConfirmActionButton
                        endpoint={`/api/v1/admin/departments/${department.id}`}
                        label="Delete"
                        variant="ghost"
                        confirmLabel="Delete this department?"
                        successMessage="Department deleted."
                        disabled={
                          department.counts.students +
                            department.counts.teachers +
                            department.counts.batches +
                            department.counts.courses >
                          0
                        }
                        title={
                          department.counts.students +
                            department.counts.teachers +
                            department.counts.batches +
                            department.counts.courses >
                          0
                            ? "Deactivate departments that are still in use instead of deleting them."
                            : undefined
                        }
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </div>

      <Card className="h-fit lg:sticky lg:top-24">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {editing ? (
              <Pencil className="size-4 text-primary" />
            ) : (
              <Plus className="size-4 text-primary" />
            )}
            {editing ? `Edit ${editing.code}` : "New department"}
          </CardTitle>
          <CardDescription>
            {editing
              ? "Update the department details. Deactivate instead of deleting departments with records."
              : "Add a department so batches, courses, students, teachers, and announcements can reference it."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form key={formKey} onSubmit={(event) => void onSubmit(event)} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <FormField label="Code" htmlFor="department-code" required hint="Uppercase letters, numbers, and hyphens (2–24 characters).">
              <Input
                id="department-code"
                name="code"
                required
                maxLength={24}
                defaultValue={editing?.code ?? ""}
                placeholder="CSE"
                className="font-mono uppercase"
              />
            </FormField>
            <FormField label="Name" htmlFor="department-name" required>
              <Input
                id="department-name"
                name="name"
                required
                maxLength={120}
                defaultValue={editing?.name ?? ""}
                placeholder="Computer Science and Engineering"
              />
            </FormField>
            <FormField label="Short name" htmlFor="department-short-name" hint="Optional display abbreviation.">
              <Input
                id="department-short-name"
                name="shortName"
                maxLength={24}
                defaultValue={editing?.shortName ?? ""}
                placeholder="CSE"
              />
            </FormField>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                name="isActive"
                defaultChecked={editing ? editing.isActive : true}
              />
              Active department
            </label>
            <FormActions
              submitting={submitting}
              submitLabel={editing ? "Save changes" : "Create department"}
              onCancel={editing ? resetForm : undefined}
            />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
