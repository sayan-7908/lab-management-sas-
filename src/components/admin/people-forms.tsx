"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { FormActions, FormField } from "@/components/admin/form-field";
import {
  TemporaryPasswordNotice,
  type IssuedTemporaryPassword,
} from "@/components/admin/temporary-password-notice";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

export interface DepartmentOption {
  id: string;
  code: string;
  name: string;
  isActive?: boolean;
}

export interface SemesterOption {
  id: string;
  number: number;
  label: string;
}

export interface BatchOption {
  id: string;
  code: string;
  name: string;
  departmentId: string;
}

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
  { value: "SUSPENDED", label: "Suspended" },
];

function departmentLabel(department: DepartmentOption): string {
  return `${department.code} — ${department.name}${department.isActive === false ? " (inactive)" : ""}`;
}

// ---------------------------------------------------------------------------
// Create forms
// ---------------------------------------------------------------------------

export function StudentCreateForm({
  departments,
  semesters,
  batches,
}: {
  departments: DepartmentOption[];
  semesters: SemesterOption[];
  batches: BatchOption[];
}) {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [issued, setIssued] = React.useState<IssuedTemporaryPassword | null>(
    null,
  );

  const disabled = departments.length === 0 || semesters.length === 0;

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const batchId = String(data.get("batchId") ?? "");
    const payload = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      phone: String(data.get("phone") ?? "").trim() || null,
      studentId: String(data.get("studentId") ?? "").trim() || null,
      departmentId: String(data.get("departmentId") ?? ""),
      currentSemesterId: String(data.get("currentSemesterId") ?? ""),
      batchId: batchId.length > 0 ? batchId : null,
      rollNumber: String(data.get("rollNumber") ?? "").trim() || null,
      admissionYear: Number(data.get("admissionYear") ?? 0),
      status: String(data.get("status") ?? "ACTIVE"),
    };
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await adminApiRequest<{
        student: {
          user: { name: string; email: string };
        };
        temporaryPassword: string;
      }>("/api/v1/admin/students", { method: "POST", body: payload });
      setIssued({
        name: result.student.user.name,
        email: result.student.user.email,
        temporaryPassword: result.temporaryPassword,
      });
      toast.success("Student account created.");
      setFormKey((value) => value + 1);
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
          <UserPlus className="size-4 text-primary" />
          New student
        </CardTitle>
        <CardDescription>
          Creates a student account with a temporary password shown once.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {issued && (
          <TemporaryPasswordNotice
            issued={issued}
            onDismiss={() => setIssued(null)}
          />
        )}
        {disabled ? (
          <Alert variant="warning">
            <AlertDescription>
              Create at least one active department and a semester in Academic
              Setup before adding students.
            </AlertDescription>
          </Alert>
        ) : (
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
            <FormField label="Full name" htmlFor="student-create-name" required>
              <Input
                id="student-create-name"
                name="name"
                required
                maxLength={120}
                placeholder="Aarav Mehta"
              />
            </FormField>
            <FormField label="Email" htmlFor="student-create-email" required>
              <Input
                id="student-create-email"
                name="email"
                type="email"
                required
                maxLength={254}
                placeholder="aarav@college.edu"
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Phone" htmlFor="student-create-phone">
                <Input
                  id="student-create-phone"
                  name="phone"
                  maxLength={20}
                  placeholder="Optional"
                />
              </FormField>
              <FormField label="Student ID" htmlFor="student-create-student-id" hint="Leave blank to auto-generate.">
                <Input
                  id="student-create-student-id"
                  name="studentId"
                  maxLength={40}
                  placeholder="Auto"
                  className="font-mono uppercase"
                />
              </FormField>
            </div>
            <FormField label="Department" htmlFor="student-create-department" required>
              <Select
                id="student-create-department"
                name="departmentId"
                required
                defaultValue=""
              >
                <option value="" disabled>
                  Select a department
                </option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {departmentLabel(department)}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Current semester" htmlFor="student-create-semester" required>
                <Select
                  id="student-create-semester"
                  name="currentSemesterId"
                  required
                  defaultValue=""
                >
                  <option value="" disabled>
                    Select
                  </option>
                  {semesters.map((semester) => (
                    <option key={semester.id} value={semester.id}>
                      {semester.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Batch" htmlFor="student-create-batch">
                <Select id="student-create-batch" name="batchId" defaultValue="">
                  <option value="">Not assigned</option>
                  {batches.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.code} — {batch.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Roll number" htmlFor="student-create-roll">
                <Input
                  id="student-create-roll"
                  name="rollNumber"
                  maxLength={40}
                  placeholder="26CS001"
                />
              </FormField>
              <FormField label="Admission year" htmlFor="student-create-year" required>
                <Input
                  id="student-create-year"
                  name="admissionYear"
                  type="number"
                  min={2000}
                  max={2100}
                  required
                  defaultValue={new Date().getFullYear()}
                />
              </FormField>
            </div>
            <FormField label="Initial status" htmlFor="student-create-status">
              <Select
                id="student-create-status"
                name="status"
                defaultValue="ACTIVE"
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormActions submitting={submitting} submitLabel="Create student" />
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function TeacherCreateForm({
  departments,
}: {
  departments: DepartmentOption[];
}) {
  const router = useRouter();
  const [formKey, setFormKey] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [issued, setIssued] = React.useState<IssuedTemporaryPassword | null>(
    null,
  );

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const joiningDate = String(data.get("joiningDate") ?? "");
    const payload = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      phone: String(data.get("phone") ?? "").trim() || null,
      teacherId: String(data.get("teacherId") ?? "").trim() || null,
      departmentId: String(data.get("departmentId") ?? ""),
      designation: String(data.get("designation") ?? "").trim() || null,
      joiningDate: joiningDate.length > 0 ? joiningDate : null,
      status: String(data.get("status") ?? "ACTIVE"),
    };
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await adminApiRequest<{
        teacher: {
          user: { name: string; email: string };
        };
        temporaryPassword: string;
      }>("/api/v1/admin/teachers", { method: "POST", body: payload });
      setIssued({
        name: result.teacher.user.name,
        email: result.teacher.user.email,
        temporaryPassword: result.temporaryPassword,
      });
      toast.success("Teacher account created.");
      setFormKey((value) => value + 1);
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
          <UserPlus className="size-4 text-primary" />
          New teacher
        </CardTitle>
        <CardDescription>
          Teacher IDs auto-increment as TCH-0001 unless you supply one.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {issued && (
          <TemporaryPasswordNotice
            issued={issued}
            onDismiss={() => setIssued(null)}
          />
        )}
        {departments.length === 0 ? (
          <Alert variant="warning">
            <AlertDescription>
              Create at least one department before adding teachers.
            </AlertDescription>
          </Alert>
        ) : (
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
            <FormField label="Full name" htmlFor="teacher-create-name" required>
              <Input
                id="teacher-create-name"
                name="name"
                required
                maxLength={120}
                placeholder="Dr. Ananya Sharma"
              />
            </FormField>
            <FormField label="Email" htmlFor="teacher-create-email" required>
              <Input
                id="teacher-create-email"
                name="email"
                type="email"
                required
                maxLength={254}
                placeholder="ananya@college.edu"
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Phone" htmlFor="teacher-create-phone">
                <Input
                  id="teacher-create-phone"
                  name="phone"
                  maxLength={20}
                  placeholder="Optional"
                />
              </FormField>
              <FormField label="Teacher ID" htmlFor="teacher-create-teacher-id" hint="Leave blank to auto-generate.">
                <Input
                  id="teacher-create-teacher-id"
                  name="teacherId"
                  maxLength={40}
                  placeholder="Auto"
                  className="font-mono uppercase"
                />
              </FormField>
            </div>
            <FormField label="Department" htmlFor="teacher-create-department" required>
              <Select
                id="teacher-create-department"
                name="departmentId"
                required
                defaultValue=""
              >
                <option value="" disabled>
                  Select a department
                </option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {departmentLabel(department)}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Designation" htmlFor="teacher-create-designation">
                <Input
                  id="teacher-create-designation"
                  name="designation"
                  maxLength={80}
                  placeholder="Assistant Professor"
                />
              </FormField>
              <FormField label="Joining date" htmlFor="teacher-create-joining">
                <Input
                  id="teacher-create-joining"
                  name="joiningDate"
                  type="date"
                />
              </FormField>
            </div>
            <FormField label="Initial status" htmlFor="teacher-create-status">
              <Select
                id="teacher-create-status"
                name="status"
                defaultValue="ACTIVE"
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormActions submitting={submitting} submitLabel="Create teacher" />
          </form>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Edit forms
// ---------------------------------------------------------------------------

export interface StudentEditValues {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  studentId: string;
  departmentId: string;
  currentSemesterId: string;
  batchId: string | null;
  rollNumber: string | null;
  admissionYear: number;
}

export function StudentEditForm({
  student,
  departments,
  semesters,
  batches,
}: {
  student: StudentEditValues;
  departments: DepartmentOption[];
  semesters: SemesterOption[];
  batches: BatchOption[];
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const batchId = String(data.get("batchId") ?? "");
    const payload = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      phone: String(data.get("phone") ?? "").trim() || null,
      studentId: String(data.get("studentId") ?? "").trim() || null,
      departmentId: String(data.get("departmentId") ?? ""),
      currentSemesterId: String(data.get("currentSemesterId") ?? ""),
      batchId: batchId.length > 0 ? batchId : null,
      rollNumber: String(data.get("rollNumber") ?? "").trim() || null,
      admissionYear: Number(data.get("admissionYear") ?? 0),
    };
    setSubmitting(true);
    setFormError(null);
    try {
      await adminApiRequest(`/api/v1/admin/students/${student.id}`, {
        method: "PATCH",
        body: payload,
      });
      toast.success("Student profile updated.");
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
        <FormField label="Full name" htmlFor="student-edit-name" required>
          <Input
            id="student-edit-name"
            name="name"
            required
            maxLength={120}
            defaultValue={student.name}
          />
        </FormField>
        <FormField label="Email" htmlFor="student-edit-email" required>
          <Input
            id="student-edit-email"
            name="email"
            type="email"
            required
            maxLength={254}
            defaultValue={student.email}
          />
        </FormField>
        <FormField label="Phone" htmlFor="student-edit-phone">
          <Input
            id="student-edit-phone"
            name="phone"
            maxLength={20}
            defaultValue={student.phone ?? ""}
          />
        </FormField>
        <FormField label="Student ID" htmlFor="student-edit-student-id" required>
          <Input
            id="student-edit-student-id"
            name="studentId"
            required
            maxLength={40}
            defaultValue={student.studentId}
            className="font-mono uppercase"
          />
        </FormField>
        <FormField label="Department" htmlFor="student-edit-department" required>
          <Select
            id="student-edit-department"
            name="departmentId"
            required
            defaultValue={student.departmentId}
          >
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {departmentLabel(department)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Current semester" htmlFor="student-edit-semester" required>
          <Select
            id="student-edit-semester"
            name="currentSemesterId"
            required
            defaultValue={student.currentSemesterId}
          >
            {semesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {semester.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Batch" htmlFor="student-edit-batch" hint="The batch must belong to the selected department.">
          <Select
            id="student-edit-batch"
            name="batchId"
            defaultValue={student.batchId ?? ""}
          >
            <option value="">Not assigned</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.code} — {batch.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Roll number" htmlFor="student-edit-roll">
          <Input
            id="student-edit-roll"
            name="rollNumber"
            maxLength={40}
            defaultValue={student.rollNumber ?? ""}
          />
        </FormField>
        <FormField label="Admission year" htmlFor="student-edit-year" required>
          <Input
            id="student-edit-year"
            name="admissionYear"
            type="number"
            min={2000}
            max={2100}
            required
            defaultValue={student.admissionYear}
          />
        </FormField>
      </div>
      <FormActions submitting={submitting} submitLabel="Save changes" />
    </form>
  );
}

export interface TeacherEditValues {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  teacherId: string;
  departmentId: string;
  designation: string | null;
  joiningDate: string | null;
}

export function TeacherEditForm({
  teacher,
  departments,
}: {
  teacher: TeacherEditValues;
  departments: DepartmentOption[];
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const joiningDate = String(data.get("joiningDate") ?? "");
    const payload = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      phone: String(data.get("phone") ?? "").trim() || null,
      teacherId: String(data.get("teacherId") ?? "").trim() || null,
      departmentId: String(data.get("departmentId") ?? ""),
      designation: String(data.get("designation") ?? "").trim() || null,
      joiningDate: joiningDate.length > 0 ? joiningDate : null,
    };
    setSubmitting(true);
    setFormError(null);
    try {
      await adminApiRequest(`/api/v1/admin/teachers/${teacher.id}`, {
        method: "PATCH",
        body: payload,
      });
      toast.success("Teacher profile updated.");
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
        <FormField label="Full name" htmlFor="teacher-edit-name" required>
          <Input
            id="teacher-edit-name"
            name="name"
            required
            maxLength={120}
            defaultValue={teacher.name}
          />
        </FormField>
        <FormField label="Email" htmlFor="teacher-edit-email" required>
          <Input
            id="teacher-edit-email"
            name="email"
            type="email"
            required
            maxLength={254}
            defaultValue={teacher.email}
          />
        </FormField>
        <FormField label="Phone" htmlFor="teacher-edit-phone">
          <Input
            id="teacher-edit-phone"
            name="phone"
            maxLength={20}
            defaultValue={teacher.phone ?? ""}
          />
        </FormField>
        <FormField label="Teacher ID" htmlFor="teacher-edit-teacher-id" required>
          <Input
            id="teacher-edit-teacher-id"
            name="teacherId"
            required
            maxLength={40}
            defaultValue={teacher.teacherId}
            className="font-mono uppercase"
          />
        </FormField>
        <FormField label="Department" htmlFor="teacher-edit-department" required>
          <Select
            id="teacher-edit-department"
            name="departmentId"
            required
            defaultValue={teacher.departmentId}
          >
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {departmentLabel(department)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Designation" htmlFor="teacher-edit-designation">
          <Input
            id="teacher-edit-designation"
            name="designation"
            maxLength={80}
            defaultValue={teacher.designation ?? ""}
          />
        </FormField>
        <FormField label="Joining date" htmlFor="teacher-edit-joining">
          <Input
            id="teacher-edit-joining"
            name="joiningDate"
            type="date"
            defaultValue={teacher.joiningDate ?? ""}
          />
        </FormField>
      </div>
      <FormActions submitting={submitting} submitLabel="Save changes" />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Status form
// ---------------------------------------------------------------------------

export function PersonStatusForm({
  kind,
  profileId,
  name,
  currentStatus,
}: {
  kind: "students" | "teachers";
  profileId: string;
  name: string;
  currentStatus: "ACTIVE" | "INACTIVE" | "SUSPENDED";
}) {
  const router = useRouter();
  const [status, setStatus] = React.useState(currentStatus);
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setSuccess(false);
    try {
      await adminApiRequest(`/api/v1/admin/${kind}/${profileId}/status`, {
        method: "PATCH",
        body: { status, reason: reason.trim() || null },
      });
      setReason("");
      setSuccess(true);
      toast.success(`${name}'s status is now ${status.toLowerCase()}.`);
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
      {success && !formError && (
        <Alert variant="success">
          <AlertDescription>
            Status updated. Any existing sessions for this account were signed
            out.
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Account status" htmlFor={`${kind}-status`} hint="Non-active accounts cannot sign in.">
          <Select
            id={`${kind}-status`}
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as "ACTIVE" | "INACTIVE" | "SUSPENDED")
            }
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Reason" htmlFor={`${kind}-status-reason`} hint="Recorded in the audit log.">
          <Input
            id={`${kind}-status-reason`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={240}
            placeholder="Optional"
          />
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={submitting || status === currentStatus}
        >
          {submitting ? "Updating..." : "Update status"}
        </Button>
        {kind === "teachers" && (
          <span className="text-xs text-muted-foreground">
            Reassign an active lab before deactivating its teacher.
          </span>
        )}
      </div>
    </form>
  );
}
