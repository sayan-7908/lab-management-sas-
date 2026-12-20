"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Lock,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { FormField } from "@/components/admin/form-field";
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
import { Textarea } from "@/components/ui/textarea";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import { formatLanguage } from "@/lib/format";

export interface TestCaseView {
  id: string;
  order: number;
  input: string;
  expectedOutput: string;
  explanation: string | null;
  isHidden: boolean;
}

interface CaseDraft {
  input: string;
  expectedOutput: string;
  explanation: string;
  isHidden: boolean;
}

const EMPTY_DRAFT: CaseDraft = {
  input: "",
  expectedOutput: "",
  explanation: "",
  isHidden: false,
};

export function TestCaseManager({
  mode,
  apiBase,
  problemId,
  testCases,
  locked,
}: {
  mode: "teacher" | "admin";
  apiBase: string;
  problemId: string;
  testCases: TestCaseView[];
  locked: boolean;
}) {
  const router = useRouter();
  const canMutate = !locked || mode === "admin";
  const requiresOverride = mode === "admin" && locked;
  const [overrideReason, setOverrideReason] = React.useState("");
  const [addDraft, setAddDraft] = React.useState<CaseDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<CaseDraft>(EMPTY_DRAFT);
  const [pending, setPending] = React.useState(false);

  const basePath = `${apiBase}/problems/${problemId}/test-cases`;

  const guardOverride = () => {
    if (requiresOverride && overrideReason.trim().length < 5) {
      toast.error("Enter an override reason of at least 5 characters.");
      return false;
    }
    return true;
  };

  const withOverride = (payload: Record<string, unknown> = {}) =>
    requiresOverride
      ? { ...payload, overrideReason: overrideReason.trim() }
      : payload;

  const startEdit = (testCase: TestCaseView) => {
    setEditingId(testCase.id);
    setEditDraft({
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      explanation: testCase.explanation ?? "",
      isHidden: testCase.isHidden,
    });
  };

  const createTestCase = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!guardOverride()) return;
    setPending(true);
    try {
      await adminApiRequest(basePath, {
        method: "POST",
        body: withOverride({
          input: addDraft.input,
          expectedOutput: addDraft.expectedOutput,
          explanation: addDraft.explanation.trim()
            ? addDraft.explanation
            : null,
          isHidden: addDraft.isHidden,
        }),
      });
      toast.success("Test case added.");
      setAddDraft(EMPTY_DRAFT);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const saveTestCase = async (
    event: React.FormEvent<HTMLFormElement>,
    testCaseId: string,
  ) => {
    event.preventDefault();
    if (!guardOverride()) return;
    setPending(true);
    try {
      await adminApiRequest(`${basePath}/${testCaseId}`, {
        method: "PATCH",
        body: withOverride({
          input: editDraft.input,
          expectedOutput: editDraft.expectedOutput,
          explanation: editDraft.explanation.trim()
            ? editDraft.explanation
            : null,
          isHidden: editDraft.isHidden,
        }),
      });
      toast.success("Test case updated.");
      setEditingId(null);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const deleteTestCase = async (testCaseId: string) => {
    if (!guardOverride()) return;
    setPending(true);
    try {
      await adminApiRequest(`${basePath}/${testCaseId}`, {
        method: "DELETE",
        body: requiresOverride
          ? { overrideReason: overrideReason.trim() }
          : undefined,
      });
      toast.success("Test case deleted.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  const moveTestCase = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= testCases.length) return;
    if (!guardOverride()) return;
    const ordered = testCases.map((testCase) => testCase.id);
    const [moved] = ordered.splice(index, 1);
    if (!moved) return;
    ordered.splice(target, 0, moved);
    setPending(true);
    try {
      await adminApiRequest(`${basePath}/reorder`, {
        method: "PUT",
        body: withOverride({ testCaseIds: ordered }),
      });
      toast.success("Test case order updated.");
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
        <CardTitle>Visible and hidden test cases</CardTitle>
        <CardDescription>
          Visible cases are shown to students as examples. Hidden cases are
          used for evaluation and never exposed to students. Published problems
          require at least one of each.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!canMutate && (
          <Alert variant="info">
            <Lock />
            <AlertDescription>
              This problem is locked because it is published, archived, or used
              in a published assignment. Only a super admin can override locked
              content with a recorded reason.
            </AlertDescription>
          </Alert>
        )}

        {requiresOverride && (
          <FormField
            label="Override reason"
            htmlFor="test-case-override-reason"
            required
            hint="Required for adding, editing, reordering, or deleting test cases on a locked problem."
          >
            <Textarea
              id="test-case-override-reason"
              value={overrideReason}
              onChange={(event) => setOverrideReason(event.target.value)}
              rows={2}
              maxLength={500}
            />
          </FormField>
        )}

        {testCases.length === 0 ? (
          <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
            No test cases yet. Add at least one visible and one hidden test case
            before publishing this problem.
          </p>
        ) : (
          <div className="space-y-3">
            {testCases.map((testCase, index) => {
              const isEditing = editingId === testCase.id;
              return (
                <div
                  key={testCase.id}
                  className="rounded-lg border bg-background p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        Case {testCase.order}
                      </span>
                      <Badge variant={testCase.isHidden ? "warning" : "info"}>
                        {testCase.isHidden ? "Hidden" : "Visible"}
                      </Badge>
                    </div>
                    {canMutate && !isEditing && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          disabled={pending || index === 0}
                          title="Move up"
                          aria-label="Move test case up"
                          onClick={() => void moveTestCase(index, -1)}
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          disabled={pending || index === testCases.length - 1}
                          title="Move down"
                          aria-label="Move test case down"
                          onClick={() => void moveTestCase(index, 1)}
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => startEdit(testCase)}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => void deleteTestCase(testCase.id)}
                        >
                          <Trash2 className="size-3.5" />
                          Delete
                        </Button>
                      </div>
                    )}
                  </div>

                  {isEditing ? (
                    <form
                      onSubmit={(event) =>
                        void saveTestCase(event, testCase.id)
                      }
                      className="mt-4 space-y-3"
                    >
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormField
                          label="Input"
                          htmlFor={`test-case-input-${testCase.id}`}
                          required
                        >
                          <Textarea
                            id={`test-case-input-${testCase.id}`}
                            value={editDraft.input}
                            onChange={(event) =>
                              setEditDraft((current) => ({
                                ...current,
                                input: event.target.value,
                              }))
                            }
                            rows={3}
                            maxLength={10_000}
                            required
                            className="font-mono text-xs"
                          />
                        </FormField>
                        <FormField
                          label="Expected output"
                          htmlFor={`test-case-output-${testCase.id}`}
                          required
                        >
                          <Textarea
                            id={`test-case-output-${testCase.id}`}
                            value={editDraft.expectedOutput}
                            onChange={(event) =>
                              setEditDraft((current) => ({
                                ...current,
                                expectedOutput: event.target.value,
                              }))
                            }
                            rows={3}
                            maxLength={10_000}
                            required
                            className="font-mono text-xs"
                          />
                        </FormField>
                      </div>
                      <FormField
                        label="Explanation (optional)"
                        htmlFor={`test-case-explanation-${testCase.id}`}
                      >
                        <Textarea
                          id={`test-case-explanation-${testCase.id}`}
                          value={editDraft.explanation}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              explanation: event.target.value,
                            }))
                          }
                          rows={2}
                          maxLength={2000}
                        />
                      </FormField>
                      <label className="flex items-center gap-2 text-sm text-foreground">
                        <Checkbox
                          checked={editDraft.isHidden}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              isHidden: event.target.checked,
                            }))
                          }
                        />
                        Hidden test case (never shown to students)
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" size="sm" disabled={pending}>
                          <Save className="size-3.5" />
                          Save test case
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => setEditingId(null)}
                        >
                          <X className="size-3.5" />
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <p className="text-xs font-medium text-muted-foreground">
                          Input
                        </p>
                        <pre className="mt-1 overflow-x-auto rounded-md bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap text-foreground">
                          {testCase.input || "—"}
                        </pre>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-muted-foreground">
                          Expected output
                        </p>
                        <pre className="mt-1 overflow-x-auto rounded-md bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap text-foreground">
                          {testCase.expectedOutput || "—"}
                        </pre>
                      </div>
                      {testCase.explanation && (
                        <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                          {testCase.explanation}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canMutate && (
          <form
            onSubmit={(event) => void createTestCase(event)}
            className="space-y-4 rounded-lg border bg-muted/20 p-4"
          >
            <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Plus className="size-4 text-primary" />
              Add a test case
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Input" htmlFor="new-test-case-input" required>
                <Textarea
                  id="new-test-case-input"
                  value={addDraft.input}
                  onChange={(event) =>
                    setAddDraft((current) => ({
                      ...current,
                      input: event.target.value,
                    }))
                  }
                  rows={3}
                  maxLength={10_000}
                  required
                  className="font-mono text-xs"
                  placeholder="5&#10;1 2 3 4 5"
                />
              </FormField>
              <FormField
                label="Expected output"
                htmlFor="new-test-case-output"
                required
              >
                <Textarea
                  id="new-test-case-output"
                  value={addDraft.expectedOutput}
                  onChange={(event) =>
                    setAddDraft((current) => ({
                      ...current,
                      expectedOutput: event.target.value,
                    }))
                  }
                  rows={3}
                  maxLength={10_000}
                  required
                  className="font-mono text-xs"
                  placeholder="15"
                />
              </FormField>
            </div>
            <FormField
              label="Explanation (optional)"
              htmlFor="new-test-case-explanation"
            >
              <Textarea
                id="new-test-case-explanation"
                value={addDraft.explanation}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    explanation: event.target.value,
                  }))
                }
                rows={2}
                maxLength={2000}
                placeholder="Shown to students when this is a visible example."
              />
            </FormField>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={addDraft.isHidden}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    isHidden: event.target.checked,
                  }))
                }
              />
              Hidden test case (never shown to students)
            </label>
            <Button type="submit" size="sm" disabled={pending}>
              <Plus className="size-3.5" />
              Add test case
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function ProblemReadOnlyTemplates({
  templates,
}: {
  templates: Array<{ language: string; starterCode: string }>;
}) {
  if (templates.length === 0) {
    return (
      <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-5 text-center text-sm text-muted-foreground">
        No starter templates yet.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {templates.map((template) => (
        <div key={template.language} className="rounded-lg border">
          <div className="border-b bg-muted/30 px-3 py-2 text-xs font-medium text-foreground">
            {formatLanguage(template.language)}
          </div>
          <pre className="overflow-x-auto p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
            {template.starterCode}
          </pre>
        </div>
      ))}
    </div>
  );
}
