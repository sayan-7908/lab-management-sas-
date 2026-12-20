import {
  Archive,
  Lock,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { TeachingActionButton } from "@/components/teaching/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function ProblemLifecyclePanel({
  mode,
  apiBase,
  problemId,
  listPath,
  status,
  isLocked,
  activeAssignmentCount,
  totalAssignmentCount,
}: {
  mode: "teacher" | "admin";
  apiBase: string;
  problemId: string;
  listPath: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  isLocked: boolean;
  activeAssignmentCount: number;
  totalAssignmentCount: number;
}) {
  const statusEndpoint = `${apiBase}/problems/${problemId}/status`;
  const deleteEndpoint = `${apiBase}/problems/${problemId}`;
  const isAdmin = mode === "admin";
  const statusReasonRequired = isAdmin && isLocked;
  const archiveReasonRequired =
    isAdmin && (isLocked || activeAssignmentCount > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lock className="size-4 text-primary" />
          Lifecycle and locking
        </CardTitle>
        <CardDescription>
          Published problems and problems used in published assignments are
          locked for teachers. Super admins can override with a recorded reason.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLocked && (
          <Alert variant="info">
            <AlertDescription>
              This problem is locked for teacher editing. Only a super admin can
              change its content, test cases, or status with an audit-logged
              override reason.
            </AlertDescription>
          </Alert>
        )}
        {activeAssignmentCount > 0 && (
          <Alert variant="warning">
            <AlertDescription>
              This problem is attached to {activeAssignmentCount} active
              assignment{activeAssignmentCount === 1 ? "" : "s"}. Archiving it
              while it is in use requires removing it from active assignments or
              a super-admin override.
            </AlertDescription>
          </Alert>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          Draft unused problems can be deleted. Once published or attached to
          assignments, archive the problem instead of deleting it. Publishing a
          problem requires starter code, at least one visible test case, and at
          least one hidden test case.
        </p>

        <div className="flex flex-wrap items-start gap-2">
          {!isAdmin && status === "DRAFT" && (
            <TeachingActionButton
              endpoint={statusEndpoint}
              method="POST"
              body={{ status: "PUBLISHED" }}
              label={
                <>
                  <Send className="size-3.5" />
                  Publish
                </>
              }
              confirmLabel="Publish this problem? It becomes locked for teacher edits."
              successMessage="Problem published."
              variant="default"
            />
          )}

          {isAdmin && status !== "PUBLISHED" && (
            <TeachingActionButton
              endpoint={statusEndpoint}
              method="POST"
              body={{ status: "PUBLISHED" }}
              label={
                <>
                  <Send className="size-3.5" />
                  Publish
                </>
              }
              confirmLabel={
                statusReasonRequired
                  ? "Publish this locked problem using a super-admin override?"
                  : "Publish this problem?"
              }
              successMessage="Problem published."
              variant="default"
              promptReason={statusReasonRequired}
              reasonRequired={statusReasonRequired}
              reasonLabel="Override reason"
            />
          )}

          {isAdmin && status !== "DRAFT" && (
            <TeachingActionButton
              endpoint={statusEndpoint}
              method="POST"
              body={{ status: "DRAFT" }}
              label={
                <>
                  <RotateCcw className="size-3.5" />
                  Return to draft
                </>
              }
              confirmLabel="Return this problem to draft using a super-admin override?"
              successMessage="Problem returned to draft."
              promptReason={statusReasonRequired}
              reasonRequired={statusReasonRequired}
              reasonLabel="Override reason"
            />
          )}

          {status !== "ARCHIVED" && (
            <TeachingActionButton
              endpoint={statusEndpoint}
              method="POST"
              body={{ status: "ARCHIVED" }}
              label={
                <>
                  <Archive className="size-3.5" />
                  Archive
                </>
              }
              confirmLabel={
                archiveReasonRequired
                  ? "Archive this problem using a super-admin override?"
                  : "Archive this problem? Students will no longer see it in active work."
              }
              successMessage="Problem archived."
              disabled={!isAdmin && activeAssignmentCount > 0}
              title={
                !isAdmin && activeAssignmentCount > 0
                  ? "Remove this problem from active assignments before archiving."
                  : undefined
              }
              promptReason={archiveReasonRequired}
              reasonRequired={archiveReasonRequired}
              reasonLabel="Override reason"
            />
          )}

          {status === "DRAFT" && (
            <TeachingActionButton
              endpoint={deleteEndpoint}
              method="DELETE"
              label={
                <>
                  <Trash2 className="size-3.5" />
                  Delete draft
                </>
              }
              confirmLabel="Permanently delete this unused draft problem and its templates and test cases?"
              successMessage="Problem deleted."
              variant="ghost"
              disabled={totalAssignmentCount > 0}
              title={
                totalAssignmentCount > 0
                  ? "This problem is attached to an assignment. Remove it from all assignments or archive it instead."
                  : undefined
              }
              redirectTo={listPath}
            />
          )}
        </div>

        {!isAdmin && status === "ARCHIVED" && (
          <p className="text-xs text-muted-foreground">
            Archived problems are read-only for teachers.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
