"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FormActions, FormField } from "@/components/admin/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

const TIMEZONE_SUGGESTIONS = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "UTC",
];

export interface SettingsSessionOption {
  id: string;
  name: string;
  dateRange: string;
  isActive: boolean;
}

export function SettingsForm({
  formKey,
  collegeName,
  timezone,
  activeSessionId,
  sessions,
}: {
  formKey: string;
  collegeName: string;
  timezone: string;
  activeSessionId: string;
  sessions: SettingsSessionOption[];
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    setFormError(null);
    try {
      await adminApiRequest("/api/v1/admin/settings", {
        method: "PUT",
        body: {
          collegeName: String(data.get("collegeName") ?? ""),
          timezone: String(data.get("timezone") ?? ""),
          activeSessionId: String(data.get("activeSessionId") ?? ""),
        },
      });
      toast.success("System settings saved.");
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      key={formKey}
      onSubmit={(event) => void onSubmit(event)}
      className="space-y-5"
    >
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <FormField
        label="College name"
        htmlFor="settings-college-name"
        required
        hint="Displayed across the platform."
      >
        <Input
          id="settings-college-name"
          name="collegeName"
          required
          maxLength={120}
          defaultValue={collegeName}
          placeholder="Your college name"
        />
      </FormField>

      <FormField
        label="Timezone"
        htmlFor="settings-timezone"
        required
        hint="Use an IANA timezone name such as Asia/Kolkata."
      >
        <Input
          id="settings-timezone"
          name="timezone"
          required
          maxLength={64}
          defaultValue={timezone}
          list="settings-timezone-options"
          placeholder="Asia/Kolkata"
        />
        <datalist id="settings-timezone-options">
          {TIMEZONE_SUGGESTIONS.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </FormField>

      <FormField
        label="Active academic session"
        htmlFor="settings-active-session"
        required
        hint="Only one session can be active. Switching updates system settings and batch/lab defaults."
      >
        <Select
          id="settings-active-session"
          name="activeSessionId"
          required
          defaultValue={activeSessionId}
        >
          <option value="" disabled>
            Select an active session
          </option>
          {sessions.map((session) => (
            <option key={session.id} value={session.id}>
              {session.name}
              {session.isActive ? " (current)" : ""} — {session.dateRange}
            </option>
          ))}
        </Select>
      </FormField>

      {sessions.length === 0 && (
        <Alert variant="warning">
          <AlertDescription>
            No academic sessions exist yet. Create one in Academic Setup before
            saving settings.
          </AlertDescription>
        </Alert>
      )}

      <FormActions submitting={submitting} submitLabel="Save settings" />
    </form>
  );
}
