"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BookOpen, CalendarRange, GraduationCap, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionButton } from "@/components/admin/confirm-action-button";
import { FormActions, FormField } from "@/components/admin/form-field";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import { formatDateOnly } from "@/lib/format";

export interface Option {
  id: string;
  label: string;
}

function useManagerForm() {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const resetForm = () => {
    setFormError(null);
    setFormKey((value) => value + 1);
  };

  const run = async (action: () => Promise<void>) => {
    setSubmitting(true);
    setFormError(null);
    try {
      await action();
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return { formKey, submitting, formError, resetForm, run, setFormError };
}

// ---------------------------------------------------------------------------
// Academic sessions
// ---------------------------------------------------------------------------

export interface SessionRow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  counts: {
    batches: number;
    labBatches: number;
    labEnrollments: number;
    labSchedules: number;
  };
}

export function AcademicSessionManager({ sessions }: { sessions: SessionRow[] }) {
  const [editing, setEditing] = React.useState<SessionRow | null>(null);
  const { formKey, submitting, formError, resetForm, run } = useManagerForm();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      name: String(data.get("name") ?? ""),
      startDate: String(data.get("startDate") ?? ""),
      endDate: String(data.get("endDate") ?? ""),
      isActive: data.get("isActive") === "on",
    };
    void run(async () => {
      if (editing) {
        await adminApiRequest(`/api/v1/admin/academic-sessions/${editing.id}`, {
          method: "PATCH",
          body: payload,
        });
        toast.success("Academic session updated.");
      } else {
        await adminApiRequest("/api/v1/admin/academic-sessions", {
          method: "POST",
          body: payload,
        });
        toast.success("Academic session created.");
      }
      setEditing(null);
      resetForm();
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        {sessions.length === 0 ? (
          <EmptyState
            icon={CalendarRange}
            title="No academic sessions yet"
            description="Create a session such as 2026-2027 and mark one as active."
          />
        ) : (
          <TableShell>
            <TableHead
              columns={["Session", "Dates", "Status", "Usage", "Actions"]}
            />
            <tbody className="divide-y">
              {sessions.map((session) => {
                const references =
                  session.counts.batches +
                  session.counts.labBatches +
                  session.counts.labEnrollments +
                  session.counts.labSchedules;
                const deleteBlocked = session.isActive || references > 0;
                return (
                  <tr key={session.id} className="align-top">
                    <td className="px-4 py-3">
                      <span className="font-medium text-foreground">
                        {session.name}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateOnly(session.startDate)} –{" "}
                      {formatDateOnly(session.endDate)}
                    </td>
                    <td className="px-4 py-3">
                      {session.isActive ? (
                        <Badge variant="success">Active</Badge>
                      ) : (
                        <StatusBadge status="INACTIVE" />
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {session.counts.batches} batches ·{" "}
                      {session.counts.labBatches} lab batches ·{" "}
                      {session.counts.labEnrollments} enrollments ·{" "}
                      {session.counts.labSchedules} schedules
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(session);
                            resetForm();
                          }}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <ConfirmActionButton
                          endpoint={`/api/v1/admin/academic-sessions/${session.id}`}
                          label="Delete"
                          variant="ghost"
                          confirmLabel="Delete this session?"
                          successMessage="Academic session deleted."
                          disabled={deleteBlocked}
                          title={
                            deleteBlocked
                              ? session.isActive
                                ? "Activate another session before deleting this one."
                                : "This session is still referenced by batches, labs, enrollments, or schedules."
                              : undefined
                          }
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

      <Card className="h-fit lg:sticky lg:top-24">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {editing ? (
              <Pencil className="size-4 text-primary" />
            ) : (
              <Plus className="size-4 text-primary" />
            )}
            {editing ? `Edit ${editing.name}` : "New academic session"}
          </CardTitle>
          <CardDescription>
            {editing
              ? "Activate another session instead of deactivating the current one."
              : "Only one session is active at a time. Activating a session updates system settings."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            key={`${editing?.id ?? "new"}-${formKey}`}
            onSubmit={onSubmit}
            className="space-y-4"
          >
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <FormField label="Session name" htmlFor="session-name" required hint="Use the YYYY-YYYY format, for example 2026-2027.">
              <Input
                id="session-name"
                name="name"
                required
                pattern="\d{4}-\d{4}"
                defaultValue={editing?.name ?? ""}
                placeholder="2026-2027"
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Start date" htmlFor="session-start" required>
                <Input
                  id="session-start"
                  name="startDate"
                  type="date"
                  required
                  defaultValue={editing?.startDate ?? ""}
                />
              </FormField>
              <FormField label="End date" htmlFor="session-end" required>
                <Input
                  id="session-end"
                  name="endDate"
                  type="date"
                  required
                  defaultValue={editing?.endDate ?? ""}
                />
              </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                name="isActive"
                defaultChecked={editing ? editing.isActive : false}
              />
              Mark as the active session
            </label>
            <FormActions
              submitting={submitting}
              submitLabel={editing ? "Save changes" : "Create session"}
              onCancel={
                editing
                  ? () => {
                      setEditing(null);
                      resetForm();
                    }
                  : undefined
              }
            />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Semesters
// ---------------------------------------------------------------------------

export interface SemesterRow {
  id: string;
  number: number;
  label: string;
  counts: { students: number; courses: number };
}

export function SemesterManager({ semesters }: { semesters: SemesterRow[] }) {
  const [editing, setEditing] = React.useState<SemesterRow | null>(null);
  const { formKey, submitting, formError, resetForm, run } = useManagerForm();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      number: Number(data.get("number") ?? 0),
      label: String(data.get("label") ?? ""),
    };
    void run(async () => {
      if (editing) {
        await adminApiRequest(`/api/v1/admin/semesters/${editing.id}`, {
          method: "PATCH",
          body: payload,
        });
        toast.success("Semester updated.");
      } else {
        await adminApiRequest("/api/v1/admin/semesters", {
          method: "POST",
          body: payload,
        });
        toast.success("Semester created.");
      }
      setEditing(null);
      resetForm();
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        {semesters.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No semesters yet"
            description="Create semesters 1 through 8 so students and courses can reference them."
          />
        ) : (
          <TableShell>
            <TableHead columns={["Number", "Label", "Usage", "Actions"]} />
            <tbody className="divide-y">
              {semesters.map((semester) => {
                const references =
                  semester.counts.students + semester.counts.courses;
                return (
                  <tr key={semester.id} className="align-top">
                    <td className="px-4 py-3 font-medium text-foreground">
                      Semester {semester.number}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {semester.label}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {semester.counts.students} students ·{" "}
                      {semester.counts.courses} courses
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(semester);
                            resetForm();
                          }}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <ConfirmActionButton
                          endpoint={`/api/v1/admin/semesters/${semester.id}`}
                          label="Delete"
                          variant="ghost"
                          confirmLabel="Delete this semester?"
                          successMessage="Semester deleted."
                          disabled={references > 0}
                          title={
                            references > 0
                              ? "This semester is still assigned to students or courses."
                              : undefined
                          }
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

      <Card className="h-fit lg:sticky lg:top-24">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {editing ? (
              <Pencil className="size-4 text-primary" />
            ) : (
              <Plus className="size-4 text-primary" />
            )}
            {editing ? `Edit semester ${editing.number}` : "New semester"}
          </CardTitle>
          <CardDescription>
            Semesters are numbered 1 through 8 and shared across departments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            key={`${editing?.id ?? "new"}-${formKey}`}
            onSubmit={onSubmit}
            className="space-y-4"
          >
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <FormField label="Semester number" htmlFor="semester-number" required>
              <Input
                id="semester-number"
                name="number"
                type="number"
                min={1}
                max={8}
                required
                defaultValue={editing?.number ?? ""}
              />
            </FormField>
            <FormField label="Label" htmlFor="semester-label" required>
              <Input
                id="semester-label"
                name="label"
                required
                maxLength={40}
                defaultValue={editing?.label ?? ""}
                placeholder="Semester 3"
              />
            </FormField>
            <FormActions
              submitting={submitting}
              submitLabel={editing ? "Save changes" : "Create semester"}
              onCancel={
                editing
                  ? () => {
                      setEditing(null);
                      resetForm();
                    }
                  : undefined
              }
            />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Batches
// ---------------------------------------------------------------------------

export interface BatchRow {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  departmentLabel: string;
  admissionYear: number;
  entrySessionId: string | null;
  entrySessionName: string | null;
  counts: {
    students: number;
    labBatches: number;
    labEnrollments: number;
    labSchedules: number;
  };
}

export function BatchManager({
  batches,
  departments,
  sessions,
}: {
  batches: BatchRow[];
  departments: Option[];
  sessions: Option[];
}) {
  const [editing, setEditing] = React.useState<BatchRow | null>(null);
  const { formKey, submitting, formError, resetForm, run } = useManagerForm();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const entrySessionId = String(data.get("entrySessionId") ?? "");
    const payload = {
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      departmentId: String(data.get("departmentId") ?? ""),
      admissionYear: Number(data.get("admissionYear") ?? 0),
      entrySessionId: entrySessionId.length > 0 ? entrySessionId : null,
    };
    void run(async () => {
      if (editing) {
        await adminApiRequest(`/api/v1/admin/batches/${editing.id}`, {
          method: "PATCH",
          body: payload,
        });
        toast.success("Batch updated.");
      } else {
        await adminApiRequest("/api/v1/admin/batches", {
          method: "POST",
          body: payload,
        });
        toast.success("Batch created.");
      }
      setEditing(null);
      resetForm();
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        {batches.length === 0 ? (
          <EmptyState
            icon={GraduationCap}
            title="No batches yet"
            description="Create a batch to group students for lab assignment and scheduling."
          />
        ) : (
          <TableShell>
            <TableHead
              columns={[
                "Batch",
                "Department",
                "Admission year",
                "Entry session",
                "Usage",
                "Actions",
              ]}
            />
            <tbody className="divide-y">
              {batches.map((batch) => {
                const references =
                  batch.counts.students +
                  batch.counts.labBatches +
                  batch.counts.labEnrollments +
                  batch.counts.labSchedules;
                return (
                  <tr key={batch.id} className="align-top">
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono">
                          {batch.code}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {batch.name}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {batch.departmentLabel}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {batch.admissionYear}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {batch.entrySessionName ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {batch.counts.students} students ·{" "}
                      {batch.counts.labBatches} lab batches ·{" "}
                      {batch.counts.labEnrollments} enrollments ·{" "}
                      {batch.counts.labSchedules} schedules
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(batch);
                            resetForm();
                          }}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <ConfirmActionButton
                          endpoint={`/api/v1/admin/batches/${batch.id}`}
                          label="Delete"
                          variant="ghost"
                          confirmLabel="Delete this batch?"
                          successMessage="Batch deleted."
                          disabled={references > 0}
                          title={
                            references > 0
                              ? "This batch still has students, labs, enrollments, or schedules."
                              : undefined
                          }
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

      <Card className="h-fit lg:sticky lg:top-24">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {editing ? (
              <Pencil className="size-4 text-primary" />
            ) : (
              <Plus className="size-4 text-primary" />
            )}
            {editing ? `Edit ${editing.code}` : "New batch"}
          </CardTitle>
          <CardDescription>
            Batches belong to a department and are used for lab batch assignment.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {departments.length === 0 ? (
            <Alert variant="warning">
              <AlertDescription>
                Create a department before adding batches.
              </AlertDescription>
            </Alert>
          ) : (
            <form
              key={`${editing?.id ?? "new"}-${formKey}`}
              onSubmit={onSubmit}
              className="space-y-4"
            >
              {formError && (
                <Alert variant="destructive">
                  <AlertDescription>{formError}</AlertDescription>
                </Alert>
              )}
              <FormField label="Batch code" htmlFor="batch-code" required hint="Uppercase letters, numbers, and hyphens.">
                <Input
                  id="batch-code"
                  name="code"
                  required
                  maxLength={24}
                  defaultValue={editing?.code ?? ""}
                  placeholder="2026-CSE-A"
                  className="font-mono uppercase"
                />
              </FormField>
              <FormField label="Batch name" htmlFor="batch-name" required>
                <Input
                  id="batch-name"
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={editing?.name ?? ""}
                  placeholder="CSE Batch A (2026)"
                />
              </FormField>
              <FormField label="Department" htmlFor="batch-department" required>
                <Select
                  id="batch-department"
                  name="departmentId"
                  required
                  defaultValue={editing?.departmentId ?? ""}
                >
                  <option value="" disabled>
                    Select a department
                  </option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Admission year" htmlFor="batch-year" required>
                  <Input
                    id="batch-year"
                    name="admissionYear"
                    type="number"
                    min={2000}
                    max={2100}
                    required
                    defaultValue={editing?.admissionYear ?? 2026}
                  />
                </FormField>
                <FormField label="Entry session" htmlFor="batch-session">
                  <Select
                    id="batch-session"
                    name="entrySessionId"
                    defaultValue={editing?.entrySessionId ?? ""}
                  >
                    <option value="">None</option>
                    {sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.label}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <FormActions
                submitting={submitting}
                submitLabel={editing ? "Save changes" : "Create batch"}
                onCancel={
                  editing
                    ? () => {
                        setEditing(null);
                        resetForm();
                      }
                    : undefined
                }
              />
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

export interface CourseRow {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  departmentLabel: string;
  semesterId: string | null;
  semesterLabel: string | null;
  credits: number | null;
  isActive: boolean;
  scheduleCount: number;
}

export function CourseManager({
  courses,
  departments,
  semesters,
}: {
  courses: CourseRow[];
  departments: Option[];
  semesters: Option[];
}) {
  const [editing, setEditing] = React.useState<CourseRow | null>(null);
  const { formKey, submitting, formError, resetForm, run } = useManagerForm();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const semesterId = String(data.get("semesterId") ?? "");
    const creditsRaw = String(data.get("credits") ?? "").trim();
    const payload = {
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      departmentId: String(data.get("departmentId") ?? ""),
      semesterId: semesterId.length > 0 ? semesterId : null,
      credits: creditsRaw.length > 0 ? Number(creditsRaw) : null,
      isActive: data.get("isActive") === "on",
    };
    void run(async () => {
      if (editing) {
        await adminApiRequest(`/api/v1/admin/courses/${editing.id}`, {
          method: "PATCH",
          body: payload,
        });
        toast.success("Course updated.");
      } else {
        await adminApiRequest("/api/v1/admin/courses", {
          method: "POST",
          body: payload,
        });
        toast.success("Course created.");
      }
      setEditing(null);
      resetForm();
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        {courses.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No courses yet"
            description="Create courses so lab schedules can reference them."
          />
        ) : (
          <TableShell>
            <TableHead
              columns={[
                "Course",
                "Department",
                "Semester",
                "Credits",
                "Status",
                "Actions",
              ]}
            />
            <tbody className="divide-y">
              {courses.map((course) => (
                <tr key={course.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono">
                        {course.code}
                      </Badge>
                      <span className="font-medium text-foreground">
                        {course.name}
                      </span>
                    </div>
                    {course.scheduleCount > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Used by {course.scheduleCount} lab schedule
                        {course.scheduleCount === 1 ? "" : "s"}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {course.departmentLabel}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {course.semesterLabel ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {course.credits ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={course.isActive ? "ACTIVE" : "INACTIVE"} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditing(course);
                          resetForm();
                        }}
                      >
                        <Pencil className="size-3.5" />
                        Edit
                      </Button>
                      <ConfirmActionButton
                        endpoint={`/api/v1/admin/courses/${course.id}`}
                        label="Delete"
                        variant="ghost"
                        confirmLabel="Delete this course?"
                        successMessage="Course deleted."
                        disabled={course.scheduleCount > 0}
                        title={
                          course.scheduleCount > 0
                            ? "This course is used by lab schedules. Deactivate it instead."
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
            {editing ? `Edit ${editing.code}` : "New course"}
          </CardTitle>
          <CardDescription>
            Courses are linked to departments and optionally to a semester.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {departments.length === 0 ? (
            <Alert variant="warning">
              <AlertDescription>
                Create a department before adding courses.
              </AlertDescription>
            </Alert>
          ) : (
            <form
              key={`${editing?.id ?? "new"}-${formKey}`}
              onSubmit={onSubmit}
              className="space-y-4"
            >
              {formError && (
                <Alert variant="destructive">
                  <AlertDescription>{formError}</AlertDescription>
                </Alert>
              )}
              <FormField label="Course code" htmlFor="course-code" required>
                <Input
                  id="course-code"
                  name="code"
                  required
                  maxLength={24}
                  defaultValue={editing?.code ?? ""}
                  placeholder="CS201"
                  className="font-mono uppercase"
                />
              </FormField>
              <FormField label="Course name" htmlFor="course-name" required>
                <Input
                  id="course-name"
                  name="name"
                  required
                  maxLength={160}
                  defaultValue={editing?.name ?? ""}
                  placeholder="Data Structures"
                />
              </FormField>
              <FormField label="Department" htmlFor="course-department" required>
                <Select
                  id="course-department"
                  name="departmentId"
                  required
                  defaultValue={editing?.departmentId ?? ""}
                >
                  <option value="" disabled>
                    Select a department
                  </option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Semester" htmlFor="course-semester">
                  <Select
                    id="course-semester"
                    name="semesterId"
                    defaultValue={editing?.semesterId ?? ""}
                  >
                    <option value="">None</option>
                    {semesters.map((semester) => (
                      <option key={semester.id} value={semester.id}>
                        {semester.label}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Credits" htmlFor="course-credits">
                  <Input
                    id="course-credits"
                    name="credits"
                    type="number"
                    min={0}
                    max={30}
                    defaultValue={editing?.credits ?? ""}
                    placeholder="4"
                  />
                </FormField>
              </div>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <Checkbox
                  name="isActive"
                  defaultChecked={editing ? editing.isActive : true}
                />
                Active course
              </label>
              <FormActions
                submitting={submitting}
                submitLabel={editing ? "Save changes" : "Create course"}
                onCancel={
                  editing
                    ? () => {
                        setEditing(null);
                        resetForm();
                      }
                    : undefined
                }
              />
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
