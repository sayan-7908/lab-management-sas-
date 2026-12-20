"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Lock,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { FormField } from "@/components/admin/form-field";
import { TableHead, TableShell } from "@/components/admin/list-controls";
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import { formatDifficulty } from "@/lib/format";

export interface AssignmentQuestionView {
  id: string;
  problemId: string;
  order: number;
  points: number;
  problem: {
    id: string;
    title: string;
    difficulty: string;
    status: string;
  };
}

export interface AssignmentProblemOption {
  id: string;
  title: string;
  difficulty: string;
  status: string;
  templateCount: number;
  visibleTestCount: number;
  hiddenTestCount: number;
}

function useOverrideReason(mode: "teacher" | "admin", locked: boolean) {
  const [reason, setReason] = React.useState("");
  const requiresReason = mode === "admin" && locked;
  const withReason = (payload: Record<string, unknown> = {}) =>
    requiresReason
      ? { ...payload, overrideReason: reason.trim() }
      : payload;
  const guard = () => {
    if (requiresReason && reason.trim().length < 5) {
      toast.error("Enter an override reason of at least 5 characters.");
      return false;
    }
    return true;
  };
  return { reason, setReason, requiresReason, withReason, guard };
}

export function AssignmentQuestionsPanel({
  mode,
  apiBase,
  assignmentId,
  assignmentStatus,
  questions,
  problems,
}: {
  mode: "teacher" | "admin";
  apiBase: string;
  assignmentId: string;
  assignmentStatus: string;
  questions: AssignmentQuestionView[];
  problems: AssignmentProblemOption[];
}) {
  const router = useRouter();
  const locked = assignmentStatus !== "DRAFT";
  const canMutate = !locked || mode === "admin";
  const override = useOverrideReason(mode, locked);
  const [selectedProblem, setSelectedProblem] = React.useState("");
  const [points, setPoints] = React.useState("10");
  const [pending, setPending] = React.useState(false);
  const [pointsDraft, setPointsDraft] = React.useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        questions.map((question) => [question.id, String(question.points)]),
      ),
  );

  const availableProblems = problems.filter(
    (problem) =>
      problem.status !== "ARCHIVED" &&
      !questions.some((question) => question.problemId === problem.id),
  );

  const addQuestion = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedProblem) {
      toast.error("Select a problem from the question bank.");
      return;
    }
    if (!override.guard()) return;
    setPending(true);
    try {
      await adminApiRequest(
        `${apiBase}/assignments/${assignmentId}/questions`,
        {
          method: "POST",
          body: override.withReason({
            problemId: selectedProblem,
            points: Number(points),
          }),
        },
      );
      toast.success("Question added to the assignment.");
      setSelectedProblem("");
      setPoints("10");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const savePoints = async (questionId: string) => {
    if (!override.guard()) return;
    setPending(true);
    try {
      await adminApiRequest(
        `${apiBase}/assignments/${assignmentId}/questions/${questionId}`,
        {
          method: "PATCH",
          body: override.withReason({
            points: Number(pointsDraft[questionId] ?? "0"),
          }),
        },
      );
      toast.success("Question points updated.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const moveQuestion = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    if (!override.guard()) return;
    const ordered = questions.map((question) => question.id);
    const [moved] = ordered.splice(index, 1);
    if (!moved) return;
    ordered.splice(target, 0, moved);
    setPending(true);
    try {
      await adminApiRequest(
        `${apiBase}/assignments/${assignmentId}/questions/reorder`,
        { method: "PUT", body: override.withReason({ questionIds: ordered }) },
      );
      toast.success("Question order updated.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const removeQuestion = async (questionId: string) => {
    if (!override.guard()) return;
    setPending(true);
    try {
      await adminApiRequest(
        `${apiBase}/assignments/${assignmentId}/questions/${questionId}`,
        {
          method: "DELETE",
          body: override.requiresReason
            ? { overrideReason: override.reason.trim() }
            : undefined,
        },
      );
      toast.success("Question removed from the assignment.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plus className="size-4 text-primary" />
          Questions and ordering
        </CardTitle>
        <CardDescription>
          Add reusable problems from the lab question bank, set marks, and
          control the order students see them in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!canMutate && (
          <Alert variant="info">
            <Lock />
            <AlertDescription>
              This assignment is {assignmentStatus.toLowerCase()} and its
              questions are locked. Only a super admin can override with a
              recorded reason.
            </AlertDescription>
          </Alert>
        )}

        {mode === "admin" && locked && (
          <FormField
            label="Override reason"
            htmlFor="question-override-reason"
            hint="Required for adding, editing, reordering, or removing questions on a locked assignment."
          >
            <Textarea
              id="question-override-reason"
              value={override.reason}
              onChange={(event) => override.setReason(event.target.value)}
              rows={2}
              maxLength={500}
            />
          </FormField>
        )}

        {questions.length === 0 ? (
          <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
            No questions attached yet. Add at least one before publishing.
          </p>
        ) : (
          <TableShell>
            <TableHead
              columns={[
                "Order",
                "Problem",
                "Difficulty",
                "Points",
                "Actions",
              ]}
            />
            <tbody className="divide-y">
              {questions.map((question, index) => (
                <tr key={question.id} className="align-top">
                  <td className="px-4 py-3 text-sm font-medium text-muted-foreground">
                    {question.order}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={
                        mode === "admin"
                          ? `/admin/problems/${question.problem.id}`
                          : `/teacher/problems/${question.problem.id}`
                      }
                      className="text-sm font-medium text-foreground hover:underline"
                    >
                      {question.problem.title}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">
                        {question.problem.status}
                      </Badge>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {formatDifficulty(question.problem.difficulty)}
                  </td>
                  <td className="px-4 py-3">
                    {canMutate ? (
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min={1}
                          max={1000}
                          className="h-8 w-20"
                          value={
                            pointsDraft[question.id] ?? String(question.points)
                          }
                          onChange={(event) =>
                            setPointsDraft((current) => ({
                              ...current,
                              [question.id]: event.target.value,
                            }))
                          }
                          aria-label={`Points for ${question.problem.title}`}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => void savePoints(question.id)}
                        >
                          <Save className="size-3.5" />
                          Save
                        </Button>
                      </div>
                    ) : (
                      <span className="text-sm font-medium text-foreground">
                        {question.points}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canMutate ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          disabled={pending || index === 0}
                          title="Move up"
                          aria-label="Move question up"
                          onClick={() => void moveQuestion(index, -1)}
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          disabled={
                            pending || index === questions.length - 1
                          }
                          title="Move down"
                          aria-label="Move question down"
                          onClick={() => void moveQuestion(index, 1)}
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => void removeQuestion(question.id)}
                        >
                          <Trash2 className="size-3.5" />
                          Remove
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        Locked
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}

        {canMutate && (
          <form
            onSubmit={(event) => void addQuestion(event)}
            className="rounded-lg border bg-muted/20 p-4"
          >
            <h3 className="mb-3 text-sm font-medium text-foreground">
              Add a question
            </h3>
            {availableProblems.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Every active problem in this lab is already attached. Create a
                new problem in the question bank first.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px_auto] sm:items-end">
                <FormField
                  label="Problem"
                  htmlFor="assignment-add-problem"
                  required
                >
                  <Select
                    id="assignment-add-problem"
                    value={selectedProblem}
                    onChange={(event) =>
                      setSelectedProblem(event.target.value)
                    }
                    required
                  >
                    <option value="" disabled>
                      Select a problem
                    </option>
                    {availableProblems.map((problem) => (
                      <option key={problem.id} value={problem.id}>
                        {problem.title} ({formatDifficulty(problem.difficulty)}
                        {problem.status === "DRAFT"
                          ? " · draft, "
                          : " · "}
                        {problem.visibleTestCount} visible /{" "}
                        {problem.hiddenTestCount} hidden tests)
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Points" htmlFor="assignment-add-points" required>
                  <Input
                    id="assignment-add-points"
                    type="number"
                    min={1}
                    max={1000}
                    value={points}
                    onChange={(event) => setPoints(event.target.value)}
                    required
                  />
                </FormField>
                <Button type="submit" disabled={pending} className="h-10">
                  <Plus className="size-4" />
                  Add question
                </Button>
              </div>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function AssignmentLifecyclePanel({
  mode,
  apiBase,
  assignmentId,
  status,
  listPath,
}: {
  mode: "teacher" | "admin";
  apiBase: string;
  assignmentId: string;
  status: string;
  listPath: string;
}) {
  const router = useRouter();
  const [reason, setReason] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [confirming, setConfirming] = React.useState<string | null>(null);

  const run = async (
    action: "publish" | "unpublish" | "archive" | "delete",
  ) => {
    if (action === "delete" && status !== "DRAFT") return;
    const needsReason =
      mode === "admin" &&
      ((action === "unpublish") ||
        ((action === "archive" || action === "delete") && status !== "DRAFT"));
    if (needsReason && reason.trim().length < 5) {
      toast.error("Provide an override reason of at least 5 characters.");
      return;
    }
    setPending(true);
    try {
      if (action === "delete") {
        await adminApiRequest(`${apiBase}/assignments/${assignmentId}`, {
          method: "DELETE",
        });
        toast.success("Draft assignment deleted.");
        router.push(listPath);
        router.refresh();
        return;
      }
      const endpoint = `${apiBase}/assignments/${assignmentId}/${action}`;
      if (action === "unpublish") {
        await adminApiRequest(endpoint, {
          method: "POST",
          body: { overrideReason: reason.trim() },
        });
      } else if (mode === "admin" && needsReason) {
        await adminApiRequest(endpoint, {
          method: "POST",
          body: { overrideReason: reason.trim() },
        });
      } else {
        await adminApiRequest(endpoint, { method: "POST" });
      }
      toast.success(
        action === "publish"
          ? "Assignment published."
          : action === "unpublish"
            ? "Assignment returned to draft."
            : "Assignment archived.",
      );
      setConfirming(null);
      setReason("");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const requiresReasonFor = (action: "unpublish" | "archive" | "delete") =>
    mode === "admin" &&
    (action === "unpublish" || status !== "DRAFT");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lock className="size-4 text-primary" />
          Lifecycle actions
        </CardTitle>
        <CardDescription>
          Draft assignments can be edited or deleted. Published assignments
          become read-only for teachers; archive retired assignments instead of
          deleting them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {status === "DRAFT" && (
          <p className="text-xs text-muted-foreground">
            Publishing validates the deadline, at least one question, and full
            readiness (starter code plus visible and hidden tests) for every
            attached problem.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {status === "DRAFT" && (
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() => void run("publish")}
            >
              Publish
            </Button>
          )}
          {mode === "admin" && status === "PUBLISHED" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirming("unpublish")}
            >
              Return to draft
            </Button>
          )}
          {status !== "ARCHIVED" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirming("archive")}
            >
              Archive
            </Button>
          )}
          {status === "DRAFT" && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => setConfirming("delete")}
            >
              <Trash2 className="size-3.5" />
              Delete draft
            </Button>
          )}
        </div>

        {confirming && (
          <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">
              {confirming === "unpublish"
                ? "This returns the assignment to draft and records an override in the audit log."
                : confirming === "archive"
                  ? "Archiving removes the assignment from active student views."
                  : "This permanently deletes the draft assignment and its question links."}
            </p>
            {requiresReasonFor(
              confirming as "unpublish" | "archive" | "delete",
            ) && (
              <FormField
                label="Override reason"
                htmlFor="lifecycle-override-reason"
                required
              >
                <Textarea
                  id="lifecycle-override-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={2}
                  maxLength={500}
                />
              </FormField>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  void run(
                    confirming as
                      | "publish"
                      | "unpublish"
                      | "archive"
                      | "delete",
                  )
                }
              >
                {pending ? "Working..." : "Confirm"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  setConfirming(null);
                  setReason("");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
