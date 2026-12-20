"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FormActions, FormField } from "@/components/admin/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { adminApiRequest, errorDetails, errorMessage } from "@/lib/admin-client";

export interface AssignmentFormInitial {
  id: string;
  labId: string;
  title: string;
  description: string;
  instructions: string | null;
  courseId: string | null;
  startAt: string;
  dueAt: string;
  allowLateSubmission: boolean;
  latePenaltyPercent: number;
  batchIds: string[];
}

export interface AssignmentFormBatchOption {
  id: string;
  code: string;
  name: string;
}

export interface AssignmentFormLabOption {
  id: string;
  code: string;
  name: string;
  status: string;
  batches: AssignmentFormBatchOption[];
}

function toLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface FormState {
  labId: string;
  title: string;
  description: string;
  instructions: string;
  courseId: string;
  startAt: string;
  dueAt: string;
  allowLateSubmission: boolean;
  latePenaltyPercent: string;
  batchIds: string[];
  overrideReason: string;
}

export function AssignmentForm({
  mode,
  apiBase,
  detailBasePath,
  assignment,
  courses,
  batches,
  labs = [],
  overrideRequired = false,
}: {
  mode: "teacher" | "admin";
  apiBase: string;
  detailBasePath: string;
  assignment?: AssignmentFormInitial;
  courses: Array<{ id: string; code: string; name: string }>;
  batches: AssignmentFormBatchOption[];
  labs?: AssignmentFormLabOption[];
  overrideRequired?: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = React.useState<FormState>(() => ({
    labId: assignment?.labId ?? labs[0]?.id ?? "",
    title: assignment?.title ?? "",
    description: assignment?.description ?? "",
    instructions: assignment?.instructions ?? "",
    courseId: assignment?.courseId ?? "",
    startAt: toLocalDateTimeInput(assignment?.startAt),
    dueAt: toLocalDateTimeInput(assignment?.dueAt),
    allowLateSubmission: assignment?.allowLateSubmission ?? false,
    latePenaltyPercent: String(assignment?.latePenaltyPercent ?? 0),
    batchIds: assignment?.batchIds ?? [],
    overrideReason: "",
  }));
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [details, setDetails] = React.useState<
    Array<{ path?: string; message?: string }>
  >([]);

  const isEditing = Boolean(assignment);
  const selectedLab = labs.find((lab) => lab.id === form.labId);
  const availableBatches =
    mode === "admin" && !isEditing
      ? (selectedLab?.batches ?? [])
      : batches;

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const toggleBatch = (batchId: string, checked: boolean) => {
    setForm((current) => ({
      ...current,
      batchIds: checked
        ? [...new Set([...current.batchIds, batchId])]
        : current.batchIds.filter((id) => id !== batchId),
    }));
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setDetails([]);

    const startAt = new Date(form.startAt);
    const dueAt = new Date(form.dueAt);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(dueAt.getTime())) {
      setFormError("Enter valid start and deadline date/time values.");
      setSubmitting(false);
      return;
    }
    if (dueAt.getTime() <= startAt.getTime()) {
      setFormError("Deadline must be after the start time.");
      setSubmitting(false);
      return;
    }
    if (overrideRequired && form.overrideReason.trim().length < 5) {
      setFormError("Provide an override reason of at least 5 characters.");
      setSubmitting(false);
      return;
    }

    const penalty = Number(form.latePenaltyPercent);
    const basePayload = {
      title: form.title,
      description: form.description,
      instructions: form.instructions.trim() ? form.instructions : null,
      courseId: form.courseId || null,
      startAt: startAt.toISOString(),
      dueAt: dueAt.toISOString(),
      allowLateSubmission: form.allowLateSubmission,
      latePenaltyPercent: Number.isFinite(penalty) ? penalty : 0,
      batchIds: form.batchIds,
    };

    try {
      if (isEditing && assignment) {
        await adminApiRequest(`${apiBase}/assignments/${assignment.id}`, {
          method: "PATCH",
          body: {
            ...basePayload,
            ...(mode === "admin" && overrideRequired
              ? { overrideReason: form.overrideReason.trim() }
              : {}),
          },
        });
        toast.success("Assignment updated.");
        setForm((current) => ({ ...current, overrideReason: "" }));
        router.refresh();
      } else {
        const created = await adminApiRequest<{ id: string }>(
          `${apiBase}/assignments`,
          {
            method: "POST",
            body: {
              ...basePayload,
              ...(mode === "admin" ? { labId: form.labId } : {}),
            },
          },
        );
        toast.success("Assignment created as a draft.");
        router.push(`${detailBasePath}/${created.id}`);
      }
    } catch (error) {
      setFormError(errorMessage(error));
      setDetails(errorDetails(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{formError}</p>
            {details.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs">
                {details.map((detail, index) => (
                  <li key={`${detail.path ?? "detail"}-${index}`}>
                    {detail.path ? `${detail.path}: ` : ""}
                    {detail.message}
                  </li>
                ))}
              </ul>
            )}
          </AlertDescription>
        </Alert>
      )}

      {mode === "admin" && !isEditing && (
        <FormField label="Lab" htmlFor="assignment-lab" required>
          <Select
            id="assignment-lab"
            value={form.labId}
            onChange={(event) => {
              const nextLabId = event.target.value;
              setForm((current) => ({
                ...current,
                labId: nextLabId,
                batchIds: [],
              }));
            }}
            required
          >
            <option value="" disabled>
              Select a lab
            </option>
            {labs.map((lab) => (
              <option key={lab.id} value={lab.id}>
                {lab.code} — {lab.name}
                {lab.status === "ACTIVE" ? "" : ` (${lab.status.toLowerCase()})`}
              </option>
            ))}
          </Select>
        </FormField>
      )}

      <FormField label="Title" htmlFor="assignment-title" required>
        <Input
          id="assignment-title"
          value={form.title}
          onChange={(event) => update("title", event.target.value)}
          required
          maxLength={160}
          placeholder="Arrays and Linked Lists Lab"
        />
      </FormField>

      <FormField label="Description" htmlFor="assignment-description" required>
        <Textarea
          id="assignment-description"
          value={form.description}
          onChange={(event) => update("description", event.target.value)}
          required
          rows={3}
          maxLength={10_000}
          placeholder="What students need to complete for this assignment."
        />
      </FormField>

      <FormField
        label="Instructions"
        htmlFor="assignment-instructions"
        hint="Optional. Shown to students alongside the assignment description."
      >
        <Textarea
          id="assignment-instructions"
          value={form.instructions}
          onChange={(event) => update("instructions", event.target.value)}
          rows={3}
          maxLength={10_000}
          placeholder="Submission rules, allowed languages, or lab notes."
        />
      </FormField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Course" htmlFor="assignment-course">
          <Select
            id="assignment-course"
            value={form.courseId}
            onChange={(event) => update("courseId", event.target.value)}
          >
            <option value="">No course</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.code} — {course.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Late penalty (%)"
          htmlFor="assignment-penalty"
          hint="Applied when late submissions are allowed."
        >
          <Input
            id="assignment-penalty"
            type="number"
            min={0}
            max={100}
            step={1}
            value={form.latePenaltyPercent}
            onChange={(event) =>
              update("latePenaltyPercent", event.target.value)
            }
          />
        </FormField>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Starts at" htmlFor="assignment-start" required>
          <Input
            id="assignment-start"
            type="datetime-local"
            value={form.startAt}
            onChange={(event) => update("startAt", event.target.value)}
            required
          />
        </FormField>
        <FormField label="Deadline" htmlFor="assignment-due" required>
          <Input
            id="assignment-due"
            type="datetime-local"
            value={form.dueAt}
            onChange={(event) => update("dueAt", event.target.value)}
            required
          />
        </FormField>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={form.allowLateSubmission}
            onChange={(event) =>
              update("allowLateSubmission", event.target.checked)
            }
          />
          Allow late submissions
        </label>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          Batch targeting (leave empty to target the whole lab)
        </p>
        {availableBatches.length === 0 ? (
          <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            No batches are linked to this lab yet. The assignment will target
            the whole lab.
          </p>
        ) : (
          <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2">
            {availableBatches.map((batch) => (
              <label
                key={batch.id}
                className="flex items-start gap-2 text-sm text-foreground"
              >
                <Checkbox
                  checked={form.batchIds.includes(batch.id)}
                  onChange={(event) =>
                    toggleBatch(batch.id, event.target.checked)
                  }
                />
                <span>
                  <span className="font-mono text-xs">{batch.code}</span>
                  <span className="block text-xs text-muted-foreground">
                    {batch.name}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      {mode === "admin" && overrideRequired && (
        <FormField
          label="Override reason"
          htmlFor="assignment-override-reason"
          required
          hint="Recorded in the audit log because this assignment is published or archived."
        >
          <Textarea
            id="assignment-override-reason"
            value={form.overrideReason}
            onChange={(event) => update("overrideReason", event.target.value)}
            rows={2}
            maxLength={500}
            required
          />
        </FormField>
      )}

      <FormActions
        submitting={submitting}
        submitLabel={isEditing ? "Save changes" : "Create assignment"}
      />
    </form>
  );
}
