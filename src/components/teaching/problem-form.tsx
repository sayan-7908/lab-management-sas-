"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Code2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormActions, FormField } from "@/components/admin/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  adminApiRequest,
  errorDetails,
  errorMessage,
} from "@/lib/admin-client";
import { formatLanguage } from "@/lib/format";

export type ProblemLanguage =
  | "PYTHON"
  | "C"
  | "CPP"
  | "JAVA"
  | "JAVASCRIPT";

export const PROBLEM_LANGUAGES: ProblemLanguage[] = [
  "PYTHON",
  "C",
  "CPP",
  "JAVA",
  "JAVASCRIPT",
];

export interface ProblemTemplateValue {
  language: ProblemLanguage;
  starterCode: string;
}

export interface ProblemFormInitial {
  id: string;
  title: string;
  description: string;
  inputFormat: string | null;
  outputFormat: string | null;
  constraints: string | null;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  visibility: "PUBLIC" | "LAB" | "ASSIGNMENT";
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  labId: string | null;
  timeLimitMs: number;
  memoryLimitKb: number;
  templates: ProblemTemplateValue[];
  isLocked: boolean;
}

export interface ProblemFormLabOption {
  id: string;
  code: string;
  name: string;
  status: string;
}

interface TemplateDraft {
  language: ProblemLanguage;
  starterCode: string;
}

function templatesFromInitial(
  templates: ProblemTemplateValue[] | undefined,
): TemplateDraft[] {
  if (templates && templates.length > 0) {
    return templates.map((template) => ({
      language: template.language,
      starterCode: template.starterCode,
    }));
  }
  if (!templates) {
    return [{ language: "PYTHON", starterCode: "" }];
  }
  return [];
}

export function ProblemForm({
  mode,
  apiBase,
  detailBasePath,
  problem,
  labs = [],
  overrideRequired = false,
}: {
  mode: "teacher" | "admin";
  apiBase: string;
  detailBasePath: string;
  problem?: ProblemFormInitial;
  labs?: ProblemFormLabOption[];
  overrideRequired?: boolean;
}) {
  const router = useRouter();
  const isEditing = Boolean(problem);
  const [title, setTitle] = React.useState(problem?.title ?? "");
  const [description, setDescription] = React.useState(
    problem?.description ?? "",
  );
  const [inputFormat, setInputFormat] = React.useState(
    problem?.inputFormat ?? "",
  );
  const [outputFormat, setOutputFormat] = React.useState(
    problem?.outputFormat ?? "",
  );
  const [constraints, setConstraints] = React.useState(
    problem?.constraints ?? "",
  );
  const [difficulty, setDifficulty] = React.useState<"EASY" | "MEDIUM" | "HARD">(
    problem?.difficulty ?? "EASY",
  );
  const [visibility, setVisibility] = React.useState<
    "PUBLIC" | "LAB" | "ASSIGNMENT"
  >(problem?.visibility ?? "LAB");
  const [labId, setLabId] = React.useState(
    problem?.labId ?? labs[0]?.id ?? "",
  );
  const [timeLimitMs, setTimeLimitMs] = React.useState(
    String(problem?.timeLimitMs ?? 2000),
  );
  const [memoryLimitKb, setMemoryLimitKb] = React.useState(
    String(problem?.memoryLimitKb ?? 262144),
  );
  const [templates, setTemplates] = React.useState<TemplateDraft[]>(() =>
    templatesFromInitial(problem?.templates),
  );
  const [overrideReason, setOverrideReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [details, setDetails] = React.useState<
    Array<{ path?: string; message?: string }>
  >([]);

  const availableLanguageOptions = PROBLEM_LANGUAGES.filter(
    (language) =>
      !templates.some((template) => template.language === language),
  );

  const updateTemplate = (
    index: number,
    patch: Partial<TemplateDraft>,
  ) => {
    setTemplates((current) =>
      current.map((template, currentIndex) =>
        currentIndex === index ? { ...template, ...patch } : template,
      ),
    );
  };

  const addTemplate = () => {
    const nextLanguage = availableLanguageOptions[0];
    if (!nextLanguage) return;
    setTemplates((current) => [
      ...current,
      { language: nextLanguage, starterCode: "" },
    ]);
  };

  const removeTemplate = (index: number) => {
    setTemplates((current) =>
      current.filter((_, currentIndex) => currentIndex !== index),
    );
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setDetails([]);

    if (mode === "admin" && !isEditing && visibility !== "PUBLIC" && !labId) {
      setFormError("Choose a lab for a lab-scoped problem.");
      setSubmitting(false);
      return;
    }
    if (overrideRequired && overrideReason.trim().length < 5) {
      setFormError("Provide an override reason of at least 5 characters.");
      setSubmitting(false);
      return;
    }
    if (templates.some((template) => template.starterCode.trim().length === 0)) {
      setFormError(
        "Starter code cannot be blank for a selected language. Remove unused languages or fill in their starter code.",
      );
      setSubmitting(false);
      return;
    }

    const payload = {
      title,
      description,
      inputFormat: inputFormat.trim() ? inputFormat : null,
      outputFormat: outputFormat.trim() ? outputFormat : null,
      constraints: constraints.trim() ? constraints : null,
      difficulty,
      timeLimitMs: Number(timeLimitMs),
      memoryLimitKb: Number(memoryLimitKb),
      templates: templates.map((template) => ({
        language: template.language,
        starterCode: template.starterCode,
      })),
      ...(mode === "admin" && !isEditing
        ? {
            visibility,
            labId: visibility === "PUBLIC" ? null : labId,
          }
        : {}),
      ...(mode === "admin" && overrideRequired
        ? { overrideReason: overrideReason.trim() }
        : {}),
    };

    try {
      if (isEditing && problem) {
        await adminApiRequest(`${apiBase}/problems/${problem.id}`, {
          method: "PATCH",
          body: payload,
        });
        toast.success("Problem updated.");
        setOverrideReason("");
        router.refresh();
      } else {
        const created = await adminApiRequest<{ id: string }>(
          `${apiBase}/problems`,
          { method: "POST", body: payload },
        );
        toast.success("Problem created as a draft.");
        router.push(`${detailBasePath}/${created.id}`);
        router.refresh();
      }
    } catch (error) {
      setFormError(errorMessage(error));
      setDetails(errorDetails(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{formError}</p>
            {details.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs">
                {details.map((detail, index) => (
                  <li key={`${detail.path ?? "detail"}-${index}`}>
                    {detail.path ? `${detail.path}: ` : ""}
                    {detail.message}
                  </li>
                ))}
              </ul>
            )}
          </AlertDescription>
        </Alert>
      )}

      {mode === "admin" && !isEditing && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Visibility" htmlFor="problem-visibility" required>
            <Select
              id="problem-visibility"
              value={visibility}
              onChange={(event) =>
                setVisibility(
                  event.target.value as
                    | "PUBLIC"
                    | "LAB"
                    | "ASSIGNMENT",
                )
              }
            >
              <option value="LAB">Lab question bank</option>
              <option value="ASSIGNMENT">Assignment only</option>
              <option value="PUBLIC">Public (no lab)</option>
            </Select>
          </FormField>
          <FormField
            label="Lab"
            htmlFor="problem-lab"
            required={visibility !== "PUBLIC"}
            hint={
              visibility === "PUBLIC"
                ? "Public problems are not tied to a lab."
                : "Choose the lab that owns this problem."
            }
          >
            <Select
              id="problem-lab"
              value={labId}
              onChange={(event) => setLabId(event.target.value)}
              disabled={visibility === "PUBLIC"}
              required={visibility !== "PUBLIC"}
            >
              <option value="" disabled>
                Select a lab
              </option>
              {labs.map((lab) => (
                <option key={lab.id} value={lab.id}>
                  {lab.code} — {lab.name}
                  {lab.status === "ACTIVE"
                    ? ""
                    : ` (${lab.status.toLowerCase()})`}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      )}

      <FormField label="Title" htmlFor="problem-title" required>
        <Input
          id="problem-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          minLength={3}
          maxLength={160}
          placeholder="Reverse a Linked List"
        />
      </FormField>

      <FormField label="Problem statement" htmlFor="problem-description" required>
        <Textarea
          id="problem-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          required
          minLength={3}
          maxLength={10_000}
          rows={5}
          placeholder="Describe the task, inputs, and expected behavior for students."
        />
      </FormField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Input format" htmlFor="problem-input-format">
          <Textarea
            id="problem-input-format"
            value={inputFormat}
            onChange={(event) => setInputFormat(event.target.value)}
            rows={3}
            maxLength={5000}
            placeholder="First line contains n, followed by n integers..."
          />
        </FormField>
        <FormField label="Output format" htmlFor="problem-output-format">
          <Textarea
            id="problem-output-format"
            value={outputFormat}
            onChange={(event) => setOutputFormat(event.target.value)}
            rows={3}
            maxLength={5000}
            placeholder="Print the resulting value on one line."
          />
        </FormField>
      </div>

      <FormField label="Constraints" htmlFor="problem-constraints">
        <Textarea
          id="problem-constraints"
          value={constraints}
          onChange={(event) => setConstraints(event.target.value)}
          rows={3}
          maxLength={5000}
          placeholder="1 <= n <= 10^5"
        />
      </FormField>

      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="Difficulty" htmlFor="problem-difficulty" required>
          <Select
            id="problem-difficulty"
            value={difficulty}
            onChange={(event) =>
              setDifficulty(
                event.target.value as "EASY" | "MEDIUM" | "HARD",
              )
            }
          >
            <option value="EASY">Easy</option>
            <option value="MEDIUM">Medium</option>
            <option value="HARD">Hard</option>
          </Select>
        </FormField>
        <FormField
          label="Time limit (ms)"
          htmlFor="problem-time-limit"
          required
          hint="100–30,000 ms"
        >
          <Input
            id="problem-time-limit"
            type="number"
            min={100}
            max={30_000}
            step={100}
            value={timeLimitMs}
            onChange={(event) => setTimeLimitMs(event.target.value)}
            required
          />
        </FormField>
        <FormField
          label="Memory limit (KB)"
          htmlFor="problem-memory-limit"
          required
          hint="1,024–1,048,576 KB"
        >
          <Input
            id="problem-memory-limit"
            type="number"
            min={1024}
            max={1_048_576}
            step={1024}
            value={memoryLimitKb}
            onChange={(event) => setMemoryLimitKb(event.target.value)}
            required
          />
        </FormField>
      </div>

      <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Code2 className="size-4 text-primary" />
              Starter code
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Add a starter template for each language students can use.
              Published problems need at least one template.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={addTemplate}
            disabled={availableLanguageOptions.length === 0}
          >
            <Plus className="size-3.5" />
            Add language
          </Button>
        </div>

        {templates.length === 0 ? (
          <p className="rounded-lg border border-dashed bg-background px-3 py-4 text-xs text-muted-foreground">
            No starter templates yet. Add at least one language before
            publishing this problem.
          </p>
        ) : (
          <div className="space-y-3">
            {templates.map((template, index) => {
              const languageChoices = PROBLEM_LANGUAGES.filter(
                (language) =>
                  language === template.language ||
                  !templates.some((entry) => entry.language === language),
              );
              return (
                <div
                  key={`${template.language}-${index}`}
                  className="space-y-2 rounded-lg border bg-background p-3"
                >
                  <div className="flex flex-wrap items-end gap-2">
                    <FormField
                      label="Language"
                      htmlFor={`problem-template-language-${index}`}
                      className="min-w-40 flex-1"
                      required
                    >
                      <Select
                        id={`problem-template-language-${index}`}
                        value={template.language}
                        onChange={(event) =>
                          updateTemplate(index, {
                            language: event.target.value as ProblemLanguage,
                          })
                        }
                      >
                        {languageChoices.map((language) => (
                          <option key={language} value={language}>
                            {formatLanguage(language)}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => removeTemplate(index)}
                    >
                      <Trash2 className="size-3.5" />
                      Remove
                    </Button>
                  </div>
                  <FormField
                    label={`${formatLanguage(template.language)} starter code`}
                    htmlFor={`problem-template-code-${index}`}
                    required
                  >
                    <Textarea
                      id={`problem-template-code-${index}`}
                      value={template.starterCode}
                      onChange={(event) =>
                        updateTemplate(index, {
                          starterCode: event.target.value,
                        })
                      }
                      rows={5}
                      maxLength={20_000}
                      required
                      className="font-mono text-xs"
                      placeholder="Write the starter code students see in the editor."
                    />
                  </FormField>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!isEditing && (
        <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
          The problem is created as a draft. After creating it, add visible and
          hidden test cases from the problem page before publishing.
        </p>
      )}

      {mode === "admin" && overrideRequired && (
        <FormField
          label="Override reason"
          htmlFor="problem-override-reason"
          required
          hint="Recorded in the audit log because this problem is locked."
        >
          <Textarea
            id="problem-override-reason"
            value={overrideReason}
            onChange={(event) => setOverrideReason(event.target.value)}
            rows={2}
            maxLength={500}
            required
          />
        </FormField>
      )}

      <FormActions
        submitting={submitting}
        submitLabel={isEditing ? "Save changes" : "Create problem"}
      />
    </form>
  );
}
