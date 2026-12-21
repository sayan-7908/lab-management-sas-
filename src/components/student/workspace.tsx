"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Clock,
  Code2,
  Cpu,
  GripVertical,
  Info,
  ListChecks,
  LoaderCircle,
  Lock,
  Play,
  Send,
  TriangleAlert,
} from "lucide-react";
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
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  getDefaultStarterCode,
  getLanguageLabel,
  getMonacoLanguage,
  type SupportedLanguage,
} from "@/lib/languages";
import { studentApiRequest, errorMessage } from "@/lib/student-client";
import { cn } from "@/lib/utils";
import {
  adjustWorkspaceSplitPercent,
  splitPercentFromPointer,
  WORKSPACE_SPLIT_DEFAULT_PERCENT,
  WORKSPACE_SPLIT_KEYBOARD_STEP,
  WORKSPACE_SPLIT_MAX_PERCENT,
  WORKSPACE_SPLIT_MIN_PERCENT,
} from "@/lib/workspace-split";

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[420px] items-center justify-center rounded-lg border bg-muted/30 text-sm text-muted-foreground">
      Loading code editor…
    </div>
  ),
});

export interface StudentWorkspaceProblem {
  id: string;
  slug: string;
  title: string;
  description: string;
  inputFormat: string | null;
  outputFormat: string | null;
  constraints: string | null;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  visibility: "PUBLIC" | "LAB" | "ASSIGNMENT";
  timeLimitMs: number;
  memoryLimitKb: number;
  templates: Array<{ language: SupportedLanguage; starterCode: string }>;
  testCases: Array<{
    id: string;
    order: number;
    input: string;
    expectedOutput: string;
    explanation: string | null;
  }>;
  hiddenTestCount: number;
}

export interface StudentWorkspaceAssignment {
  id: string;
  title: string;
  description: string;
  instructions: string | null;
  startAt: string;
  dueAt: string;
  allowLateSubmission: boolean;
  latePenaltyPercent: number;
  lab: { id: string; code: string; name: string };
  course: { id: string; code: string; name: string } | null;
  question: { id: string; order: number; points: number; problemId: string };
}

export interface StudentWorkspaceAssignmentOption {
  id: string;
  title: string;
  startAt: string;
  dueAt: string;
  allowLateSubmission: boolean;
  isOpen: boolean;
  isPastDue: boolean;
}

export interface StudentWorkspaceSubmission {
  id: string;
  problem: {
    id: string;
    slug: string;
    title: string;
    difficulty: string;
  };
  assignment: {
    id: string;
    title: string;
    dueAt: string;
    questionId: string;
    order: number;
    points: number;
  } | null;
  language: string;
  isRunOnly: boolean;
  status: string;
  submittedAt: string;
  completedAt: string | null;
  executionTimeMs: number | null;
  memoryKb: number | null;
  passedTests: number | null;
  totalTests: number | null;
  compileOutput: string | null;
  customInput: string | null;
  stdout: string | null;
  stderr: string | null;
  sourceCode: string;
  results: Array<{
    order: number;
    verdict: string;
    executionTimeMs: number | null;
    memoryKb: number | null;
    testCaseId?: string | null;
    stdout?: string | null;
    stderr?: string | null;
  }>;
}

interface StudentWorkspaceProps {
  problem: StudentWorkspaceProblem;
  assignment: StudentWorkspaceAssignment | null;
  assignmentOptions: StudentWorkspaceAssignmentOption[];
  permissions: {
    canRun: boolean;
    canSubmit: boolean;
    reason: string | null;
    code: string | null;
  };
  supportedLanguages: SupportedLanguage[];
  initialLanguage: SupportedLanguage;
  initialCodes: Record<string, string>;
}

type MobileTab = "problem" | "code" | "results";

function buildInitialCodes(
  problem: StudentWorkspaceProblem,
  languages: SupportedLanguage[],
): Record<string, string> {
  const templateByLanguage = new Map(
    problem.templates.map((template) => [template.language, template.starterCode]),
  );
  const codes: Record<string, string> = {};
  for (const language of languages) {
    codes[language] =
      templateByLanguage.get(language) ?? getDefaultStarterCode(language);
  }
  return codes;
}

function isHiddenResult(result: StudentWorkspaceSubmission["results"][number]) {
  return (
    !("testCaseId" in result) &&
    !("stdout" in result) &&
    !("stderr" in result)
  );
}

function formatDateTimeShort(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function ResultOutput({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-56 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
        {value}
      </pre>
    </div>
  );
}

export function StudentWorkspace({
  problem,
  assignment,
  assignmentOptions,
  permissions,
  supportedLanguages,
  initialLanguage,
  initialCodes,
}: StudentWorkspaceProps) {
  const router = useRouter();
  const [language, setLanguage] = React.useState<SupportedLanguage>(initialLanguage);
  const [codeByLanguage, setCodeByLanguage] = React.useState<Record<string, string>>(
    () => {
      const initial = buildInitialCodes(problem, supportedLanguages);
      return { ...initial, ...initialCodes };
    },
  );
  const [customInput, setCustomInput] = React.useState("");
  const [activeSubmission, setActiveSubmission] =
    React.useState<StudentWorkspaceSubmission | null>(null);
  const [busyAction, setBusyAction] = React.useState<"run" | "submit" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [mobileTab, setMobileTab] = React.useState<MobileTab>("problem");
  const splitContainerRef = React.useRef<HTMLDivElement>(null);
  const stopResizeRef = React.useRef<(() => void) | null>(null);
  const [splitPercent, setSplitPercent] = React.useState(
    WORKSPACE_SPLIT_DEFAULT_PERCENT,
  );
  const [isResizing, setIsResizing] = React.useState(false);

  React.useEffect(() => {
    return () => {
      stopResizeRef.current?.();
    };
  }, []);

  const handleResizePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const container = splitContainerRef.current;
      if (!container) return;
      event.preventDefault();
      stopResizeRef.current?.();
      setIsResizing(true);

      const updateFromPointer = (clientX: number) => {
        const rect = container.getBoundingClientRect();
        setSplitPercent(splitPercentFromPointer(clientX, rect));
      };
      const handlePointerMove = (moveEvent: PointerEvent) => {
        updateFromPointer(moveEvent.clientX);
      };
      const stopResizing = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", stopResizing);
        window.removeEventListener("pointercancel", stopResizing);
        stopResizeRef.current = null;
        setIsResizing(false);
      };

      updateFromPointer(event.clientX);
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", stopResizing);
      window.addEventListener("pointercancel", stopResizing);
      stopResizeRef.current = stopResizing;
    },
    [],
  );

  const handleResizeKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setSplitPercent((current) =>
          adjustWorkspaceSplitPercent(
            current,
            -WORKSPACE_SPLIT_KEYBOARD_STEP,
          ),
        );
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setSplitPercent((current) =>
          adjustWorkspaceSplitPercent(current, WORKSPACE_SPLIT_KEYBOARD_STEP),
        );
      } else if (event.key === "Home") {
        event.preventDefault();
        setSplitPercent(WORKSPACE_SPLIT_MIN_PERCENT);
      } else if (event.key === "End") {
        event.preventDefault();
        setSplitPercent(WORKSPACE_SPLIT_MAX_PERCENT);
      }
    },
    [],
  );

  const code = codeByLanguage[language] ?? "";
  const isJudging =
    activeSubmission !== null &&
    (activeSubmission.status === "PENDING" ||
      activeSubmission.status === "RUNNING");
  const actionInProgress = busyAction !== null || isJudging;

  React.useEffect(() => {
    if (!activeSubmission) return;
    if (
      activeSubmission.status !== "PENDING" &&
      activeSubmission.status !== "RUNNING"
    ) {
      return;
    }
    const submissionId = activeSubmission.id;
    let cancelled = false;
    let timer: number | undefined;

    async function poll() {
      try {
        const next = await studentApiRequest<StudentWorkspaceSubmission>(
          `/api/v1/student/submissions/${submissionId}`,
        );
        if (cancelled) return;
        setActiveSubmission(next);
        if (next.status !== "PENDING" && next.status !== "RUNNING") {
          router.refresh();
          return;
        }
      } catch (pollError) {
        if (!cancelled) setError(errorMessage(pollError));
      }
      if (!cancelled) {
        timer = window.setTimeout(poll, 1_200);
      }
    }

    timer = window.setTimeout(poll, 1_000);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeSubmission, router]);

  function updateCode(nextValue: string | undefined) {
    if (nextValue === undefined) return;
    setCodeByLanguage((previous) => ({ ...previous, [language]: nextValue }));
  }

  async function executeSubmission(kind: "run" | "submit") {
    if (actionInProgress) return;
    if (kind === "run" && !permissions.canRun) return;
    if (kind === "submit" && !permissions.canSubmit) return;
    if (code.trim().length === 0) {
      setError("Source code cannot be empty.");
      return;
    }
    setBusyAction(kind);
    setError(null);
    setMobileTab("results");
    try {
      const endpoint =
        kind === "run" ? "/api/v1/student/run" : "/api/v1/student/submissions";
      const response = await studentApiRequest<StudentWorkspaceSubmission>(
        endpoint,
        {
          method: "POST",
          body:
            kind === "run"
              ? {
                  problemId: problem.id,
                  assignmentId: assignment?.id ?? null,
                  language,
                  sourceCode: code,
                  customInput:
                    customInput.length > 0 ? customInput : null,
                }
              : {
                  problemId: problem.id,
                  assignmentId: assignment?.id ?? null,
                  language,
                  sourceCode: code,
                },
        },
      );
      setActiveSubmission(response);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusyAction(null);
    }
  }

  const actionBlockedReason =
    permissions.reason ??
    (!permissions.canRun && !permissions.canSubmit
      ? "This problem is not accepting runs or submissions right now."
      : null);

  return (
    <div className="space-y-4">
      <div className="flex gap-2 lg:hidden" role="tablist" aria-label="Workspace panels">
        {(
          [
            ["problem", "Problem"],
            ["code", "Code"],
            ["results", "Results"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mobileTab === value}
            onClick={() => setMobileTab(value)}
            className={cn(
              "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
              mobileTab === value
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:bg-accent",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {actionBlockedReason && (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertDescription>
            <p className="font-medium text-foreground">{actionBlockedReason}</p>
          </AlertDescription>
        </Alert>
      )}

      <div
        ref={splitContainerRef}
        className={cn(
          "flex flex-col gap-4 lg:grid lg:grid-cols-[var(--workspace-split)_1rem_minmax(0,1fr)] lg:gap-0",
          isResizing && "select-none",
        )}
        style={
          { "--workspace-split": `${splitPercent}%` } as React.CSSProperties
        }
      >
        <section
          id="student-problem-panel"
          className={cn(
            "min-w-0 space-y-4 lg:col-start-1",
            mobileTab === "problem" ? "block" : "hidden lg:block",
          )}
          aria-label="Problem statement"
        >
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <Code2 className="size-4 text-primary" />
                {problem.title}
              </CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-2">
                <StatusBadge status={problem.difficulty} />
                <Badge variant="outline" className="gap-1">
                  <Clock className="size-3" />
                  {problem.timeLimitMs} ms
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <Cpu className="size-3" />
                  {problem.memoryLimitKb} KB
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <Lock className="size-3" />
                  {problem.hiddenTestCount} hidden test
                  {problem.hiddenTestCount === 1 ? "" : "s"}
                </Badge>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {assignment && (
                <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href={`/student/assignments/${assignment.id}`}
                      className="font-medium text-foreground hover:underline"
                    >
                      {assignment.title}
                    </Link>
                    <Badge variant="outline" className="font-mono">
                      {assignment.lab.code}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Question {assignment.question.order} ·{" "}
                    {assignment.question.points} points · Due{" "}
                    {formatDateTimeShort(assignment.dueAt)}
                    {assignment.allowLateSubmission
                      ? ` · Late allowed (${assignment.latePenaltyPercent}% penalty)`
                      : ""}
                  </p>
                  {assignment.instructions && (
                    <p className="mt-2 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                      {assignment.instructions}
                    </p>
                  )}
                </div>
              )}

              {assignmentOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>Assignment context:</span>
                  {assignmentOptions.map((option) => (
                    <Link
                      key={option.id}
                      href={`/student/problems/${problem.slug}?assignmentId=${option.id}`}
                      className={cn(
                        "rounded-full border px-2 py-0.5 transition-colors hover:bg-accent",
                        assignment?.id === option.id
                          ? "border-primary bg-primary/10 text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {option.title}
                      {option.isPastDue
                        ? " (past due)"
                        : option.isOpen
                          ? " (open)"
                          : " (upcoming)"}
                    </Link>
                  ))}
                  {assignment && (
                    <Link
                      href={`/student/problems/${problem.slug}`}
                      className="rounded-full border px-2 py-0.5 transition-colors hover:bg-accent"
                    >
                      Practice mode
                    </Link>
                  )}
                </div>
              )}

              <div>
                <h3 className="text-sm font-medium text-foreground">Description</h3>
                <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                  {problem.description}
                </p>
              </div>
              {problem.inputFormat && (
                <div>
                  <h3 className="text-sm font-medium text-foreground">
                    Input format
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {problem.inputFormat}
                  </p>
                </div>
              )}
              {problem.outputFormat && (
                <div>
                  <h3 className="text-sm font-medium text-foreground">
                    Output format
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {problem.outputFormat}
                  </p>
                </div>
              )}
              {problem.constraints && (
                <div>
                  <h3 className="text-sm font-medium text-foreground">
                    Constraints
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {problem.constraints}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ListChecks className="size-4 text-primary" />
                Sample tests
              </CardTitle>
              <CardDescription>
                Visible samples used by Run. Submit also runs hidden tests whose
                details stay hidden.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {problem.testCases.length === 0 ? (
                <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-4 text-xs text-muted-foreground">
                  No visible sample tests are configured. Use custom input with
                  Run, or submit to run the hidden tests.
                </p>
              ) : (
                problem.testCases.map((testCase) => (
                  <div
                    key={testCase.id}
                    className="rounded-lg border p-3 text-xs"
                  >
                    <p className="font-medium text-foreground">
                      Sample {testCase.order}
                    </p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <ResultOutput label="Input" value={testCase.input} />
                      <ResultOutput
                        label="Expected output"
                        value={testCase.expectedOutput}
                      />
                    </div>
                    {testCase.explanation && (
                      <p className="mt-2 leading-relaxed text-muted-foreground">
                        {testCase.explanation}
                      </p>
                    )}
                  </div>
                ))
              )}
              {problem.hiddenTestCount > 0 && (
                <p className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  {problem.hiddenTestCount} hidden test
                  {problem.hiddenTestCount === 1 ? "" : "s"} run on Submit. Only
                  the pass/fail verdict, time, and memory are reported.
                </p>
              )}
            </CardContent>
          </Card>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize problem and code panels"
          aria-valuemin={WORKSPACE_SPLIT_MIN_PERCENT}
          aria-valuemax={WORKSPACE_SPLIT_MAX_PERCENT}
          aria-valuenow={splitPercent}
          aria-controls="student-problem-panel student-editor-panel"
          tabIndex={0}
          title="Drag to resize panels. Use Left/Right arrow keys to adjust, or double-click to reset."
          onPointerDown={handleResizePointerDown}
          onKeyDown={handleResizeKeyDown}
          onDoubleClick={() =>
            setSplitPercent(WORKSPACE_SPLIT_DEFAULT_PERCENT)
          }
          className={cn(
            "group hidden outline-none lg:col-start-2 lg:flex lg:cursor-col-resize lg:items-center lg:justify-center lg:rounded-md lg:focus-visible:ring-2 lg:focus-visible:ring-ring",
            isResizing && "bg-accent/60",
          )}
        >
          <span className="flex h-16 w-4 items-center justify-center rounded-full text-muted-foreground transition-colors group-hover:bg-accent group-hover:text-foreground">
            <GripVertical className="size-4" aria-hidden="true" />
          </span>
        </div>

        <section
          id="student-editor-panel"
          className={cn(
            "min-w-0 space-y-4 lg:col-start-3",
            mobileTab === "problem" ? "hidden lg:block" : "block",
          )}
          aria-label="Code editor and results"
        >
          <Card className={cn(mobileTab === "results" && "hidden lg:flex")}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                <span className="flex items-center gap-2">
                  <Code2 className="size-4 text-primary" />
                  Code editor
                </span>
                <Select
                  aria-label="Programming language"
                  className="h-9 w-40"
                  value={language}
                  onChange={(event) =>
                    setLanguage(event.target.value as SupportedLanguage)
                  }
                  disabled={busyAction !== null}
                >
                  {supportedLanguages.map((value) => (
                    <option key={value} value={value}>
                      {getLanguageLabel(value)}
                    </option>
                  ))}
                </Select>
              </CardTitle>
              <CardDescription>
                Use the selected language template or edit freely. Your code is
                judged in an isolated sandbox.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {error && (
                <Alert variant="destructive">
                  <TriangleAlert />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <div className="overflow-hidden rounded-lg border">
                <MonacoEditor
                  height="440px"
                  language={getMonacoLanguage(language)}
                  theme="vs-dark"
                  value={code}
                  onChange={updateCode}
                  options={{
                    fontSize: 14,
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 4,
                    padding: { top: 12 },
                    fontFamily:
                      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="custom-input"
                  className="text-xs font-medium text-foreground"
                >
                  Custom input (optional, Run only)
                </label>
                <Textarea
                  id="custom-input"
                  className="min-h-20 font-mono text-xs"
                  placeholder="Provide stdin for a single custom run. Leave empty to run the visible sample tests."
                  value={customInput}
                  onChange={(event) => setCustomInput(event.target.value)}
                  disabled={busyAction !== null}
                  maxLength={10_000}
                />
                <p className="text-[11px] text-muted-foreground">
                  Run never affects progress or scores. Submit evaluates all
                  visible and hidden tests.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void executeSubmission("run")}
                  disabled={
                    !permissions.canRun || actionInProgress || busyAction !== null
                  }
                >
                  {busyAction === "run" ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Play className="size-4" />
                  )}
                  Run
                </Button>
                <Button
                  type="button"
                  onClick={() => void executeSubmission("submit")}
                  disabled={
                    !permissions.canSubmit ||
                    actionInProgress ||
                    busyAction !== null
                  }
                >
                  {busyAction === "submit" ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Send className="size-4" />
                  )}
                  Submit
                </Button>
                {isJudging && (
                  <span className="text-xs text-muted-foreground">
                    Waiting for the judge to finish…
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className={cn(mobileTab === "code" && "hidden lg:flex")}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <ListChecks className="size-4 text-primary" />
                Results
                {activeSubmission && (
                  <>
                    <StatusBadge status={activeSubmission.status} />
                    <Badge variant="outline">
                      {activeSubmission.isRunOnly ? "Run" : "Submit"}
                    </Badge>
                  </>
                )}
              </CardTitle>
              <CardDescription>
                {activeSubmission
                  ? `${getLanguageLabel(activeSubmission.language)} · submitted ${formatDateTimeShort(activeSubmission.submittedAt)}`
                  : "Run or submit your solution to see verdicts and test details here."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!activeSubmission ? (
                <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
                  No execution results yet. Choose Run for sample tests or
                  Submit for a graded evaluation.
                </p>
              ) : (
                <>
                  {isJudging && (
                    <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                      <LoaderCircle className="size-4 animate-spin" />
                      {activeSubmission.status === "PENDING"
                        ? "Queued for judging…"
                        : "Executing test cases…"}
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border p-3">
                      <p className="text-[11px] text-muted-foreground">Verdict</p>
                      <div className="mt-1">
                        <StatusBadge status={activeSubmission.status} />
                      </div>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-[11px] text-muted-foreground">Tests</p>
                      <p className="mt-1 text-sm font-medium text-foreground tabular-nums">
                        {activeSubmission.passedTests ?? "—"} /{" "}
                        {activeSubmission.totalTests ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-[11px] text-muted-foreground">Time</p>
                      <p className="mt-1 text-sm font-medium text-foreground tabular-nums">
                        {activeSubmission.executionTimeMs !== null
                          ? `${activeSubmission.executionTimeMs} ms`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-[11px] text-muted-foreground">Memory</p>
                      <p className="mt-1 text-sm font-medium text-foreground tabular-nums">
                        {activeSubmission.memoryKb !== null
                          ? `${activeSubmission.memoryKb} KB`
                          : "—"}
                      </p>
                    </div>
                  </div>

                  {activeSubmission.status === "SYSTEM_ERROR" && (
                    <Alert variant="warning">
                      <TriangleAlert />
                      <AlertDescription>
                        The judging service could not complete this request.
                        Please try again in a moment.
                      </AlertDescription>
                    </Alert>
                  )}

                  {activeSubmission.compileOutput &&
                    activeSubmission.status !== "SYSTEM_ERROR" && (
                      <ResultOutput
                        label="Compiler output"
                        value={activeSubmission.compileOutput}
                      />
                    )}

                  {activeSubmission.isRunOnly &&
                    activeSubmission.status !== "SYSTEM_ERROR" && (
                      <div className="space-y-3">
                        {activeSubmission.customInput !== null && (
                          <ResultOutput
                            label="Custom input"
                            value={activeSubmission.customInput}
                          />
                        )}
                        {activeSubmission.stdout !== null && (
                          <ResultOutput
                            label="Standard output"
                            value={activeSubmission.stdout}
                          />
                        )}
                        {activeSubmission.stderr !== null && (
                          <ResultOutput
                            label="Standard error"
                            value={activeSubmission.stderr}
                          />
                        )}
                      </div>
                    )}

                  {activeSubmission.results.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-sm font-medium text-foreground">
                        Test results
                      </h3>
                      {activeSubmission.results.map((result) => {
                        const hidden = isHiddenResult(result);
                        return (
                          <div
                            key={result.order}
                            className="rounded-lg border p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-foreground">
                                {hidden
                                  ? `Hidden test #${result.order}`
                                  : `Test #${result.order}`}
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <StatusBadge status={result.verdict} />
                                <span className="text-muted-foreground tabular-nums">
                                  {result.executionTimeMs !== null
                                    ? `${result.executionTimeMs} ms`
                                    : "—"}{" "}
                                  ·{" "}
                                  {result.memoryKb !== null
                                    ? `${result.memoryKb} KB`
                                    : "—"}
                                </span>
                              </div>
                            </div>
                            {hidden ? (
                              <p className="mt-2 text-muted-foreground">
                                Hidden test input, expected output, and output
                                details are not shown.
                              </p>
                            ) : (
                              <div className="mt-2 space-y-2">
                                {result.stdout !== null &&
                                  result.stdout !== undefined && (
                                    <ResultOutput
                                      label="Standard output"
                                      value={result.stdout}
                                    />
                                  )}
                                {result.stderr !== null &&
                                  result.stderr !== undefined && (
                                    <ResultOutput
                                      label="Standard error"
                                      value={result.stderr}
                                    />
                                  )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                    <span>
                      {activeSubmission.isRunOnly
                        ? "Runs are for practice and never update progress."
                        : "Only an accepted submission marks this problem solved."}
                    </span>
                    <Link
                      href={`/student/submissions/${activeSubmission.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      Open submission
                    </Link>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
    </div>
  );
}
