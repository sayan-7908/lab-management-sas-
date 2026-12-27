"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { FormActions, FormField } from "@/components/admin/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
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

export interface TeacherOption {
  id: string;
  teacherId: string;
  designation: string | null;
  user: { name: string; email: string };
  department: { code: string; name: string };
  labAssignments?: Array<{
    lab: { id: string; code: string; name: string; status: string };
  }>;
}

function teacherOptionLabel(teacher: TeacherOption): string {
  const currentLabs = teacher.labAssignments?.map((entry) => entry.lab.code) ?? [];
  const labSuffix =
    currentLabs.length > 0 ? ` · Assigned labs: ${currentLabs.join(", ")}` : "";
  return `${teacher.user.name} (${teacher.teacherId}) — ${teacher.department.code}${labSuffix}`;
}

export function LabCreateForm({ teachers }: { teachers: TeacherOption[] }) {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [status, setStatus] = React.useState("DRAFT");
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const teacherId = String(data.get("teacherId") ?? "");
    const payload = {
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      roomNumber: String(data.get("roomNumber") ?? ""),
      capacity: Number(data.get("capacity") ?? 0),
      description: String(data.get("description") ?? "").trim() || null,
      status,
      teacherId: teacherId.length > 0 ? teacherId : null,
    };
    setSubmitting(true);
    setFormError(null);
    try {
      const lab = await adminApiRequest<{ id: string }>("/api/v1/admin/labs", {
        method: "POST",
        body: payload,
      });
      toast.success("Lab created.");
      router.push(`/admin/labs/${lab.id}`);
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plus className="size-4 text-primary" />
          New lab
        </CardTitle>
        <CardDescription>
          An active lab requires exactly one responsible teacher.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          key={formKey}
          onSubmit={(event) => void onSubmit(event)}
          className="space-y-4"
        >
          {formError && (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Lab code" htmlFor="lab-create-code" required>
              <Input
                id="lab-create-code"
                name="code"
                required
                maxLength={24}
                placeholder="LAB-PROG-1"
                className="font-mono uppercase"
              />
            </FormField>
            <FormField label="Room number" htmlFor="lab-create-room" required>
              <Input
                id="lab-create-room"
                name="roomNumber"
                required
                maxLength={40}
                placeholder="A-204"
              />
            </FormField>
          </div>
          <FormField label="Lab name" htmlFor="lab-create-name" required>
            <Input
              id="lab-create-name"
              name="name"
              required
              maxLength={120}
              placeholder="Programming Lab I"
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Capacity" htmlFor="lab-create-capacity" required>
              <Input
                id="lab-create-capacity"
                name="capacity"
                type="number"
                min={1}
                max={1000}
                required
                defaultValue={40}
              />
            </FormField>
            <FormField label="Initial status" htmlFor="lab-create-status">
              <Select
                id="lab-create-status"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="DRAFT">Draft</option>
                <option value="ACTIVE">Active</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Description" htmlFor="lab-create-description">
            <Textarea
              id="lab-create-description"
              name="description"
              maxLength={2000}
              rows={3}
              placeholder="What this lab is used for."
            />
          </FormField>
          <FormField
            label="Responsible teacher"
            htmlFor="lab-create-teacher"
            required={status === "ACTIVE"}
            hint={
              status === "ACTIVE"
                ? "Required for active labs. Active teachers can be assigned to multiple labs."
                : "Optional while the lab is a draft."
            }
          >
            <Select
              id="lab-create-teacher"
              name="teacherId"
              required={status === "ACTIVE"}
              defaultValue=""
            >
              <option value="">No teacher yet</option>
              {teachers.map((teacher) => (
                <option key={teacher.id} value={teacher.id}>
                  {teacherOptionLabel(teacher)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormActions
            submitting={submitting}
            submitLabel="Create lab"
            onCancel={() => {
              setFormKey((value) => value + 1);
              setStatus("DRAFT");
            }}
            cancelLabel="Clear"
          />
        </form>
      </CardContent>
    </Card>
  );
}

export interface LabEditValues {
  id: string;
  code: string;
  name: string;
  roomNumber: string;
  capacity: number;
  description: string | null;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  hasTeacher: boolean;
}

export function LabEditForm({ lab }: { lab: LabEditValues }) {
  const router = useRouter();
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const archived = lab.status === "ARCHIVED";

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      roomNumber: String(data.get("roomNumber") ?? ""),
      capacity: Number(data.get("capacity") ?? 0),
      description: String(data.get("description") ?? "").trim() || null,
      ...(archived
        ? {}
        : { status: String(data.get("status") ?? "DRAFT") }),
    };
    setSubmitting(true);
    setFormError(null);
    try {
      await adminApiRequest(`/api/v1/admin/labs/${lab.id}`, {
        method: "PATCH",
        body: payload,
      });
      toast.success("Lab updated.");
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Lab code" htmlFor="lab-edit-code" required>
          <Input
            id="lab-edit-code"
            name="code"
            required
            maxLength={24}
            defaultValue={lab.code}
            className="font-mono uppercase"
          />
        </FormField>
        <FormField label="Room number" htmlFor="lab-edit-room" required>
          <Input
            id="lab-edit-room"
            name="roomNumber"
            required
            maxLength={40}
            defaultValue={lab.roomNumber}
          />
        </FormField>
      </div>
      <FormField label="Lab name" htmlFor="lab-edit-name" required>
        <Input
          id="lab-edit-name"
          name="name"
          required
          maxLength={120}
          defaultValue={lab.name}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Capacity" htmlFor="lab-edit-capacity" required>
          <Input
            id="lab-edit-capacity"
            name="capacity"
            type="number"
            min={1}
            max={1000}
            required
            defaultValue={lab.capacity}
          />
        </FormField>
        <FormField
          label="Status"
          htmlFor="lab-edit-status"
          hint={
            archived
              ? "Archived labs cannot be reactivated."
              : lab.hasTeacher
                ? "Active labs require a responsible teacher."
                : "Assign a teacher before activating."
          }
        >
          <Select
            id="lab-edit-status"
            name="status"
            disabled={archived}
            defaultValue={archived ? "ARCHIVED" : lab.status}
          >
            {archived && <option value="ARCHIVED">Archived</option>}
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
          </Select>
        </FormField>
      </div>
      <FormField label="Description" htmlFor="lab-edit-description">
        <Textarea
          id="lab-edit-description"
          name="description"
          maxLength={2000}
          rows={3}
          defaultValue={lab.description ?? ""}
        />
      </FormField>
      <FormActions submitting={submitting} submitLabel="Save changes" />
    </form>
  );
}

export function LabTeacherForm({
  labId,
  currentTeacherName,
  teachers,
  readOnly,
}: {
  labId: string;
  currentTeacherName: string | null;
  teachers: TeacherOption[];
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  if (readOnly) {
    return (
      <Alert variant="info">
        <AlertDescription>
          Archived labs cannot receive teacher assignments.
        </AlertDescription>
      </Alert>
    );
  }

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      teacherId: String(data.get("teacherId") ?? ""),
      reason: String(data.get("reason") ?? "").trim() || null,
    };
    setSubmitting(true);
    setFormError(null);
    try {
      await adminApiRequest(`/api/v1/admin/labs/${labId}/teacher`, {
        method: "PUT",
        body: payload,
      });
      toast.success(
        currentTeacherName ? "Responsible teacher reassigned." : "Teacher assigned.",
      );
      setFormKey((value) => value + 1);
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  if (teachers.length === 0) {
    return (
      <Alert variant={currentTeacherName ? "info" : "warning"}>
        <AlertDescription>
          No active teacher accounts are available. Create or activate a teacher
          account first.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <form
      key={formKey}
      onSubmit={(event) => void onSubmit(event)}
      className="space-y-4"
    >
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <FormField
        label={currentTeacherName ? "New responsible teacher" : "Responsible teacher"}
        htmlFor="lab-teacher-select"
        required
        hint="Reassigning ends this lab's current assignment and keeps it in history. The teacher's other lab assignments are not affected."
      >
        <Select id="lab-teacher-select" name="teacherId" required defaultValue="">
          <option value="" disabled>
            Select a teacher
          </option>
          {teachers.map((teacher) => (
            <option key={teacher.id} value={teacher.id}>
              {teacherOptionLabel(teacher)}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label="Reason" htmlFor="lab-teacher-reason" hint="Optional audit note for this assignment change.">
        <Input
          id="lab-teacher-reason"
          name="reason"
          maxLength={240}
          placeholder="For example: semester rotation"
        />
      </FormField>
      <FormActions
        submitting={submitting}
        submitLabel={currentTeacherName ? "Reassign teacher" : "Assign teacher"}
      />
    </form>
  );
}

export function LabArchiveCard({
  labId,
  status,
}: {
  labId: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
}) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (status === "ARCHIVED") {
    return (
      <Alert variant="warning">
        <AlertDescription>
          This lab is archived. Assignments, batches, enrollments, and schedules
          are read-only.
        </AlertDescription>
      </Alert>
    );
  }

  const archive = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await adminApiRequest(`/api/v1/admin/labs/${labId}`, {
        method: "PATCH",
        body: { status: "ARCHIVED" },
      });
      toast.success("Lab archived.");
      setConfirming(false);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!confirming ? (
        <p className="text-sm text-muted-foreground">
          Archiving ends the active teacher assignment and makes lab records
          read-only. It cannot be undone in this phase.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Archive this lab and unassign its teacher? This cannot be undone.
        </p>
      )}
      {!confirming ? (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-3 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
        >
          Archive lab
        </button>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void archive()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-destructive px-3 text-xs font-medium text-destructive-foreground transition-colors hover:bg-destructive/90 disabled:opacity-50"
          >
            {submitting ? "Archiving..." : "Confirm archive"}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => setConfirming(false)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
