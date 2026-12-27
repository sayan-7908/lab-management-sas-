import { FlaskConical } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Alert, AlertDescription } from "@/components/ui/alert";

export function NoActiveLabNotice({
  description = "Your teacher account is not currently assigned as the responsible teacher of any active lab. Ask a Super Admin to assign you to a lab before managing rosters, assignments, or the question bank.",
}: {
  description?: string;
}) {
  return (
    <EmptyState
      icon={FlaskConical}
      title="No active lab assigned"
      description={description}
    />
  );
}

export function ArchivedLabNotice({ labName }: { labName: string }) {
  return (
    <Alert variant="warning">
      <AlertDescription>
        {labName} is not active. Lab content is read-only for teachers while the
        lab is archived or in draft. Assignment and question-bank changes
        require an active lab.
      </AlertDescription>
    </Alert>
  );
}
