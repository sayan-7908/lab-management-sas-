"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionButton } from "@/components/admin/confirm-action-button";
import { FormActions, FormField } from "@/components/admin/form-field";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import { formatDayOfWeek } from "@/lib/format";

export interface BatchOption {
  id: string;
  code: string;
  name: string;
  departmentId?: string;
  admissionYear?: number;
}

export interface CourseOption {
  id: string;
  code: string;
  name: string;
}

export interface SessionOption {
  id: string;
  name: string;
  isActive: boolean;
}

export interface StudentOption {
  id: string;
  studentId: string;
  rollNumber: string | null;
  user: { name: string; email: string };
  department: { id: string; code: string; name: string };
  batch: { id: string; code: string; name: string } | null;
}

function fieldValue(data: FormData, name: string): string {
  return String(data.get(name) ?? "").trim();
}

// ---------------------------------------------------------------------------
// Add batch form
// ---------------------------------------------------------------------------

export function LabBatchForm({
  labId,
  batches,
  sessions,
  activeSessionId,
}: {
  labId: string;
  batches: BatchOption[];
  sessions: SessionOption[];
  activeSessionId: string | null;
}) {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const defaultSessionId =
    activeSessionId ?? sessions.find((session) => session.isActive)?.id ?? sessions[0]?.id ?? "";

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const sessionId = fieldValue(data, "academicSessionId");
    const payload = {
      batchId: fieldValue(data, "batchId"),
      ...(sessionId.length > 0 ? { academicSessionId: sessionId } : {}),
      enrollStudents: data.get("enrollStudents") === "on",
    };
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await adminApiRequest<{
        enrolled: number;
        reactivated: number;
      }>(`/api/v1/admin/labs/${labId}/batches`, {
        method: "POST",
        body: payload,
      });
      toast.success(
        `Batch assigned. ${result.enrolled} enrolled, ${result.reactivated} reactivated.`,
      );
      setFormKey((value) => value + 1);
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  if (batches.length === 0) {
    return (
      <Alert variant="warning">
        <AlertDescription>
          Create a batch in Academic Setup before assigning batches to this lab.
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
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Batch" htmlFor="lab-batch-select" required>
          <Select id="lab-batch-select" name="batchId" required defaultValue="">
            <option value="" disabled>
              Select a batch
            </option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.code} — {batch.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Academic session" htmlFor="lab-batch-session">
          <Select
            id="lab-batch-session"
            name="academicSessionId"
            defaultValue={defaultSessionId}
          >
            {sessions.length === 0 && (
              <option value="">Uses active session</option>
            )}
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.name}
                {session.isActive ? " (active)" : ""}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <Checkbox name="enrollStudents" defaultChecked className="mt-0.5" />
        <span>
          Enroll active students in this batch immediately
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Respects lab capacity and skips already enrolled students.
          </span>
        </span>
      </label>
      <FormActions submitting={submitting} submitLabel="Assign batch" />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Manual enrollment form
// ---------------------------------------------------------------------------

export function LabEnrollmentForm({
  labId,
  students,
  sessions,
  activeSessionId,
}: {
  labId: string;
  students: StudentOption[];
  sessions: SessionOption[];
  activeSessionId: string | null;
}) {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const defaultSessionId =
    activeSessionId ?? sessions.find((session) => session.isActive)?.id ?? sessions[0]?.id ?? "";

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const sessionId = fieldValue(data, "academicSessionId");
    const payload = {
      studentId: fieldValue(data, "studentId"),
      ...(sessionId.length > 0 ? { academicSessionId: sessionId } : {}),
    };
    setSubmitting(true);
    setFormError(null);
    try {
      await adminApiRequest(`/api/v1/admin/labs/${labId}/enrollments`, {
        method: "POST",
        body: payload,
      });
      toast.success("Student enrolled in the lab.");
      setFormKey((value) => value + 1);
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  if (students.length === 0) {
    return (
      <Alert variant="info">
        <AlertDescription>
          There are no active students to enroll. Create or activate a student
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
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Student"
          htmlFor="lab-enrollment-student"
          required
          hint="Students must already belong to a batch."
        >
          <Select
            id="lab-enrollment-student"
            name="studentId"
            required
            defaultValue=""
          >
            <option value="" disabled>
              Select a student
            </option>
            {students.map((student) => (
              <option key={student.id} value={student.id}>
                {student.user.name} ({student.studentId})
                {student.batch ? ` — ${student.batch.code}` : " — no batch"}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Academic session" htmlFor="lab-enrollment-session">
          <Select
            id="lab-enrollment-session"
            name="academicSessionId"
            defaultValue={defaultSessionId}
          >
            {sessions.length === 0 && (
              <option value="">Uses active session</option>
            )}
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.name}
                {session.isActive ? " (active)" : ""}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <FormActions submitting={submitting} submitLabel="Enroll student" />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Enrollment status form
// ---------------------------------------------------------------------------

export function EnrollmentStatusForm({
  labId,
  enrollmentId,
  currentStatus,
  readOnly,
}: {
  labId: string;
  enrollmentId: string;
  currentStatus: "ACTIVE" | "DROPPED" | "COMPLETED";
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = React.useState(currentStatus);
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  if (readOnly) {
    return <StatusBadge status={currentStatus} />;
  }

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      await adminApiRequest(`/api/v1/admin/labs/${labId}/enrollments/${enrollmentId}`, {
        method: "PATCH",
        body: { status, reason: reason.trim() || null },
      });
      setReason("");
      toast.success("Enrollment status updated.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      className="flex flex-wrap items-center gap-1.5"
    >
      <Select
        aria-label="Enrollment status"
        value={status}
        onChange={(event) =>
          setStatus(event.target.value as "ACTIVE" | "DROPPED" | "COMPLETED")
        }
        className="h-8 w-28 text-xs"
      >
        <option value="ACTIVE">Active</option>
        <option value="DROPPED">Dropped</option>
        <option value="COMPLETED">Completed</option>
      </Select>
      <Input
        aria-label="Reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={240}
        placeholder="Reason (optional)"
        className="h-8 w-36 text-xs"
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={submitting || status === currentStatus}
      >
        {submitting ? "..." : "Update"}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Schedule manager
// ---------------------------------------------------------------------------

export interface ScheduleRow {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room: string | null;
  isActive: boolean;
  batch: { id: string; code: string; name: string } | null;
  course: { id: string; code: string; name: string } | null;
  academicSession: { id: string; name: string; isActive: boolean };
}

const DAY_OPTIONS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 7, label: "Sunday" },
];

export function ScheduleManager({
  labId,
  schedules,
  batches,
  courses,
  sessions,
  activeSessionId,
  readOnly,
}: {
  labId: string;
  schedules: ScheduleRow[];
  batches: BatchOption[];
  courses: CourseOption[];
  sessions: SessionOption[];
  activeSessionId: string | null;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<ScheduleRow | null>(null);
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const defaultSessionId =
    activeSessionId ?? sessions.find((session) => session.isActive)?.id ?? sessions[0]?.id ?? "";

  const resetForm = () => {
    setEditing(null);
    setFormError(null);
    setFormKey((value) => value + 1);
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const sessionId = fieldValue(data, "academicSessionId");
    const batchId = fieldValue(data, "batchId");
    const courseId = fieldValue(data, "courseId");
    const payload = {
      batchId: batchId.length > 0 ? batchId : null,
      courseId: courseId.length > 0 ? courseId : null,
      ...(sessionId.length > 0 ? { academicSessionId: sessionId } : {}),
      dayOfWeek: Number(data.get("dayOfWeek") ?? 1),
      startTime: fieldValue(data, "startTime"),
      endTime: fieldValue(data, "endTime"),
      room: fieldValue(data, "room") || null,
      isActive: data.get("isActive") === "on",
    };
    setSubmitting(true);
    setFormError(null);
    try {
      if (editing) {
        await adminApiRequest(
          `/api/v1/admin/labs/${labId}/schedules/${editing.id}`,
          { method: "PATCH", body: payload },
        );
        toast.success("Schedule updated.");
      } else {
        await adminApiRequest(`/api/v1/admin/labs/${labId}/schedules`, {
          method: "POST",
          body: payload,
        });
        toast.success("Schedule created.");
      }
      resetForm();
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const canCreate = !readOnly && sessions.length > 0;

  return (
    <div className="space-y-4">
      {schedules.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No schedule slots yet"
          description="Add weekly time slots for batches and courses taught in this lab."
        />
      ) : (
        <TableShell>
          <TableHead
            columns={[
              "Day",
              "Time",
              "Batch",
              "Course",
              "Session",
              "Room",
              "Status",
              ...(readOnly ? [] : ["Actions"]),
            ]}
          />
          <tbody className="divide-y">
            {schedules.map((schedule) => (
              <tr key={schedule.id} className="align-top">
                <td className="px-4 py-3 font-medium text-foreground">
                  {formatDayOfWeek(schedule.dayOfWeek)}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-foreground">
                  {schedule.startTime}–{schedule.endTime}
                </td>
                <td className="px-4 py-3 text-xs text-muted-foreground">
                  {schedule.batch
                    ? `${schedule.batch.code} — ${schedule.batch.name}`
                    : "—"}
                </td>
                <td className="px-4 py-3 text-xs text-muted-foreground">
                  {schedule.course
                    ? `${schedule.course.code} — ${schedule.course.name}`
                    : "—"}
                </td>
                <td className="px-4 py-3 text-xs text-muted-foreground">
                  {schedule.academicSession.name}
                  {schedule.academicSession.isActive ? " (active)" : ""}
                </td>
                <td className="px-4 py-3 text-xs text-muted-foreground">
                  {schedule.room ?? "—"}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge
                    status={schedule.isActive ? "ACTIVE" : "INACTIVE"}
                  />
                </td>
                {!readOnly && (
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditing(schedule);
                          setFormError(null);
                          setFormKey((value) => value + 1);
                        }}
                      >
                        <Pencil className="size-3.5" />
                        Edit
                      </Button>
                      <ConfirmActionButton
                        endpoint={`/api/v1/admin/labs/${labId}/schedules/${schedule.id}`}
                        label="Delete"
                        variant="ghost"
                        confirmLabel="Delete this schedule?"
                        successMessage="Schedule deleted."
                      />
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      {!readOnly &&
        (canCreate ? (
          <div className="rounded-xl border bg-muted/20 p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
                {editing ? (
                  <Pencil className="size-3.5 text-primary" />
                ) : (
                  <Plus className="size-3.5 text-primary" />
                )}
                {editing
                  ? `Edit ${formatDayOfWeek(editing.dayOfWeek)} ${editing.startTime}–${editing.endTime}`
                  : "Add schedule slot"}
              </h3>
            </div>
            <form
              key={`${editing?.id ?? "new"}-${formKey}`}
              onSubmit={(event) => void onSubmit(event)}
              className="space-y-4"
            >
              {formError && (
                <Alert variant="destructive">
                  <AlertDescription>{formError}</AlertDescription>
                </Alert>
              )}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <FormField label="Day" htmlFor="schedule-day" required>
                  <Select
                    id="schedule-day"
                    name="dayOfWeek"
                    defaultValue={editing?.dayOfWeek ?? 1}
                  >
                    {DAY_OPTIONS.map((day) => (
                      <option key={day.value} value={day.value}>
                        {day.label}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Start time" htmlFor="schedule-start" required>
                  <Input
                    id="schedule-start"
                    name="startTime"
                    type="time"
                    required
                    defaultValue={editing?.startTime ?? "09:00"}
                  />
                </FormField>
                <FormField label="End time" htmlFor="schedule-end" required>
                  <Input
                    id="schedule-end"
                    name="endTime"
                    type="time"
                    required
                    defaultValue={editing?.endTime ?? "11:00"}
                  />
                </FormField>
                <FormField label="Room" htmlFor="schedule-room">
                  <Input
                    id="schedule-room"
                    name="room"
                    maxLength={40}
                    defaultValue={editing?.room ?? ""}
                    placeholder="A-204"
                  />
                </FormField>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <FormField label="Batch" htmlFor="schedule-batch">
                  <Select
                    id="schedule-batch"
                    name="batchId"
                    defaultValue={editing?.batch?.id ?? ""}
                  >
                    <option value="">No specific batch</option>
                    {batches.map((batch) => (
                      <option key={batch.id} value={batch.id}>
                        {batch.code} — {batch.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Course" htmlFor="schedule-course">
                  <Select
                    id="schedule-course"
                    name="courseId"
                    defaultValue={editing?.course?.id ?? ""}
                  >
                    <option value="">No specific course</option>
                    {courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.code} — {course.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Academic session" htmlFor="schedule-session">
                  <Select
                    id="schedule-session"
                    name="academicSessionId"
                    defaultValue={
                      editing?.academicSession.id ?? defaultSessionId
                    }
                  >
                    {sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.name}
                        {session.isActive ? " (active)" : ""}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <Checkbox
                  name="isActive"
                  defaultChecked={editing ? editing.isActive : true}
                />
                Active schedule slot
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <FormActions
                  submitting={submitting}
                  submitLabel={editing ? "Save schedule" : "Add schedule"}
                  onCancel={editing ? resetForm : undefined}
                />
              </div>
            </form>
            {!editing && (
              <p className="mt-3 text-xs text-muted-foreground">
                Active schedule slots in the same lab, session, and day cannot
                overlap.
              </p>
            )}
          </div>
        ) : (
          <Alert variant="warning">
            <AlertDescription>
              Create an academic session in Academic Setup before adding lab
              schedules.
            </AlertDescription>
          </Alert>
        ))}
    </div>
  );
}
