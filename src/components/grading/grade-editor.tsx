"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Save, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { TeachingActionButton } from "@/components/teaching/action-button";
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
import { Textarea } from "@/components/ui/textarea";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

export interface GradeEditorQuestion {
  id: string;
  order: number;
  title: string;
  points: number;
  autoScore: number;
  finalScore: number;
  feedback: string | null;
}

export function GradeEditor({
  mode,
  studentId,
  assignmentId,
  assignmentTotal,
  assignmentFinalScore,
  assignmentFeedback,
  questions,
  isFinalized,
}: {
  mode: "TEACHER" | "ADMIN";
  studentId: string;
  assignmentId: string;
  assignmentTotal: number;
  assignmentFinalScore: number;
  assignmentFeedback: string | null;
  questions: GradeEditorQuestion[];
  isFinalized: boolean;
}) {
  const router = useRouter();
  const apiBase =
    mode === "ADMIN" ? "/api/v1/admin/grades" : "/api/v1/teacher/grades";
  const query = `?assignmentId=${encodeURIComponent(assignmentId)}`;
  const requiresOverride = mode === "ADMIN" && isFinalized;

  const [overrideReason, setOverrideReason] = React.useState("");
  const [scope, setScope] = React.useState<"ASSIGNMENT" | "QUESTION">(
    "ASSIGNMENT",
  );
  const [questionId, setQuestionId] = React.useState(questions[0]?.id ?? "");
  const selectedQuestion =
    questions.find((question) => question.id === questionId) ?? null;
  const maxScore =
    scope === "ASSIGNMENT" ? assignmentTotal : (selectedQuestion?.points ?? 0);
  const [newScore, setNewScore] = React.useState(String(assignmentFinalScore));
  const [reason, setReason] = React.useState("");
  const [adjusting, setAdjusting] = React.useState(false);

  const handleScopeChange = (nextScope: "ASSIGNMENT" | "QUESTION") => {
    setScope(nextScope);
    if (nextScope === "ASSIGNMENT") {
      setNewScore(String(assignmentFinalScore));
    } else if (selectedQuestion) {
      setNewScore(String(selectedQuestion.finalScore));
    }
  };

  const handleQuestionChange = (nextQuestionId: string) => {
    setQuestionId(nextQuestionId);
    const next = questions.find((question) => question.id === nextQuestionId);
    if (next) setNewScore(String(next.finalScore));
  };

  const [feedback, setFeedback] = React.useState(assignmentFeedback ?? "");
  const [questionFeedback, setQuestionFeedback] = React.useState<
    Record<string, string>
  >(() =>
    Object.fromEntries(
      questions.map((question) => [question.id, question.feedback ?? ""]),
    ),
  );
  const [savingFeedback, setSavingFeedback] = React.useState(false);

  const guardOverride = (): string | null => {
    const trimmed = overrideReason.trim();
    if (requiresOverride && trimmed.length < 5) {
      toast.error("Enter an override reason of at least 5 characters.");
      return null;
    }
    return trimmed;
  };

  const submitAdjustment = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      toast.error("Provide an adjustment reason of at least 5 characters.");
      return;
    }
    const score = Number(newScore);
    if (!Number.isInteger(score) || score < 0 || score > maxScore) {
      toast.error(`Marks must be a whole number between 0 and ${maxScore}.`);
      return;
    }
    if (scope === "QUESTION" && !questionId) {
      toast.error("Select the question to adjust.");
      return;
    }
    const override = guardOverride();
    if (requiresOverride && override === null) return;
    setAdjusting(true);
    try {
      await adminApiRequest(`${apiBase}/${studentId}/adjust${query}`, {
        method: "POST",
        body: {
          scope,
          ...(scope === "QUESTION" ? { assignmentQuestionId: questionId } : {}),
          newScore: score,
          reason: trimmedReason,
          ...(requiresOverride && override ? { overrideReason: override } : {}),
        },
      });
      toast.success("Marks adjusted and recorded in the audit log.");
      setReason("");
      if (mode === "ADMIN") setOverrideReason("");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdjusting(false);
    }
  };

  const submitFeedback = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const override = guardOverride();
    if (requiresOverride && override === null) return;
    setSavingFeedback(true);
    try {
      await adminApiRequest(`${apiBase}/${studentId}/feedback${query}`, {
        method: "POST",
        body: {
          feedback: feedback.trim().length > 0 ? feedback.trim() : null,
          questionFeedback: questions.map((question) => ({
            assignmentQuestionId: question.id,
            feedback:
              (questionFeedback[question.id] ?? "").trim().length > 0
                ? (questionFeedback[question.id] ?? "").trim()
                : null,
          })),
          ...(requiresOverride && override ? { overrideReason: override } : {}),
        },
      });
      toast.success("Feedback saved.");
      if (mode === "ADMIN") setOverrideReason("");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingFeedback(false);
    }
  };

  return (
    <div className="space-y-6">
      {isFinalized && (
        <Alert variant={mode === "ADMIN" ? "warning" : "info"}>
          <ShieldAlert />
          <AlertDescription>
            {mode === "ADMIN"
              ? "This grade is finalized. Changing marks, feedback, or recalculating requires an override reason, and every change is recorded in the audit log."
              : "This grade is finalized. Teachers cannot modify finalized marks or feedback; only a Super Admin override can change them."}
          </AlertDescription>
        </Alert>
      )}

      {mode === "ADMIN" && isFinalized && (
        <Card>
          <CardHeader>
            <CardTitle>Override reason</CardTitle>
            <CardDescription>
              Required for any change to this finalized grade (minimum 5
              characters). Stored with the audit entry.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              value={overrideReason}
              onChange={(event) => setOverrideReason(event.target.value)}
              rows={2}
              maxLength={500}
              placeholder="Explain why this finalized grade must change."
            />
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Adjust marks</CardTitle>
            <CardDescription>
              {isFinalized && mode === "TEACHER"
                ? "Finalized grades are locked for teachers."
                : `Award or adjust marks within the configured maximum of ${assignmentTotal}.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitAdjustment} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
                  Adjustment scope
                  <Select
                    value={scope}
                    onChange={(event) =>
                      handleScopeChange(
                        event.target.value === "QUESTION"
                          ? "QUESTION"
                          : "ASSIGNMENT",
                      )
                    }
                    disabled={questions.length === 0}
                  >
                    <option value="ASSIGNMENT">
                      Assignment total (max {assignmentTotal})
                    </option>
                    {questions.length > 0 && (
                      <option value="QUESTION">Specific question</option>
                    )}
                  </Select>
                </label>
                {scope === "QUESTION" && (
                  <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
                    Question
                    <Select
                      value={questionId}
                      onChange={(event) =>
                        handleQuestionChange(event.target.value)
                      }
                    >
                      {questions.map((question) => (
                        <option key={question.id} value={question.id}>
                          Q{question.order}. {question.title} (max{" "}
                          {question.points})
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
                  New marks (0–{maxScore})
                  <Input
                    type="number"
                    min={0}
                    max={maxScore}
                    step={1}
                    value={newScore}
                    onChange={(event) => setNewScore(event.target.value)}
                    required
                  />
                </label>
              </div>
              <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
                Reason (required, recorded in grade history and audit log)
                <Textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder="Explain the manual mark change (minimum 5 characters)."
                  required
                />
              </label>
              <Button
                type="submit"
                size="sm"
                disabled={
                  adjusting || (isFinalized && mode === "TEACHER")
                }
              >
                {adjusting ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                Save marks adjustment
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Feedback</CardTitle>
            <CardDescription>
              {isFinalized
                ? "Finalized feedback is visible to the student only after finalization."
                : "Draft feedback is hidden from the student until the grade is finalized."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitFeedback} className="space-y-4">
              <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
                Assignment feedback
                <Textarea
                  value={feedback}
                  onChange={(event) => setFeedback(event.target.value)}
                  rows={3}
                  maxLength={4000}
                  placeholder="Overall remarks for the student."
                />
              </label>
              {questions.length > 0 && (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    Per-question feedback
                  </p>
                  {questions.map((question) => (
                    <label
                      key={question.id}
                      className="block space-y-1.5 text-xs font-medium text-muted-foreground"
                    >
                      Q{question.order}. {question.title}
                      <Textarea
                        value={questionFeedback[question.id] ?? ""}
                        onChange={(event) =>
                          setQuestionFeedback((current) => ({
                            ...current,
                            [question.id]: event.target.value,
                          }))
                        }
                        rows={2}
                        maxLength={4000}
                        placeholder="Optional feedback for this question."
                      />
                    </label>
                  ))}
                </div>
              )}
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={
                  savingFeedback || (isFinalized && mode === "TEACHER")
                }
              >
                {savingFeedback && (
                  <LoaderCircle className="size-3.5 animate-spin" />
                )}
                Save feedback
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Finalization and recalculation</CardTitle>
          <CardDescription>
            Recalculation recomputes automatic scores from accepted submissions
            and preserves manual adjustments. Finalizing makes marks and
            feedback visible to the student.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-start gap-3">
          {!isFinalized && (
            <TeachingActionButton
              endpoint={`${apiBase}/${studentId}/finalize${query}`}
              body={{}}
              label="Finalize grade"
              confirmLabel="Finalize this grade? Marks and feedback become visible to the student."
              successMessage="Grade finalized."
              variant="default"
              promptReason={mode === "ADMIN"}
              reasonRequired={false}
              reasonLabel="Override reason"
              reasonPlaceholder="Optional note for the audit log."
            />
          )}
          {(!isFinalized || mode === "ADMIN") && (
            <TeachingActionButton
              endpoint={`${apiBase}/${studentId}/recalculate${query}`}
              body={{}}
              label="Recalculate automatically"
              confirmLabel="Recalculate this grade from current submissions and assignment rules?"
              successMessage="Grade recalculated."
              promptReason={mode === "ADMIN"}
              reasonRequired={mode === "ADMIN" && isFinalized}
              reasonLabel="Override reason"
              reasonPlaceholder="Explain why the finalized grade must be recalculated."
            />
          )}
          {isFinalized && mode === "TEACHER" && (
            <p className="text-xs text-muted-foreground">
              This grade is finalized and locked. Contact a Super Admin if an
              override is required.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
