import { GraduationCap } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";

export function StudentProfileMissingNotice({
  title = "Student profile not set up",
}: {
  title?: string;
}) {
  return (
    <EmptyState
      icon={GraduationCap}
      title={title}
      description="Your account is active, but no student record is linked to it yet. Contact your college administrator to link your profile and lab enrolment."
    />
  );
}
