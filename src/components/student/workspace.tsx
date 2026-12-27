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
  RefreshCw,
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
import {
  isJudgeWaitTimedOut,
  JUDGE_POLL_INTERVAL_MS,
} from "@/lib/judge-wait";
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

const MonacoEditor = dynamic(() => import("@/components/student/code-editor"), {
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

function getLanguageExtension(language: SupportedLanguage): string {
  switch (language) {
    case "PYTHON":
      return "py";
    case "C":
      return "c";
    case "CPP":
      return "cpp";
    case "JAVA":
      return "java";
    case "JAVASCRIPT":
      return "js";
  }
}

function ResultOutput({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1.5 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
        {label}
      </p>
      <pre className="max-h-56 overflow-auto rounded-lg border border-border/70 bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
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
  const [judgeWaitTimedOut, setJudgeWaitTimedOut] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const pollStartedAtRef = React.useRef(0);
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
  const showJudging = isJudging && !judgeWaitTimedOut;
  const actionInProgress = busyAction !== null || showJudging;

  React.useEffect(() => {
    if (!activeSubmission) return;
    if (
      activeSubmission.status !== "PENDING" &&
      activeSubmission.status !== "RUNNING"
    ) {
      return;
    }
    if (judgeWaitTimedOut) return;
    const submissionId = activeSubmission.id;
    let cancelled = false;
    let timer: number | undefined;

    async function poll() {
      if (isJudgeWaitTimedOut(pollStartedAtRef.current, Date.now())) {
        if (!cancelled) setJudgeWaitTimedOut(true);
        return;
      }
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
        timer = window.setTimeout(poll, JUDGE_POLL_INTERVAL_MS);
      }
    }

    timer = window.setTimeout(poll, JUDGE_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeSubmission, judgeWaitTimedOut, router]);

  function resumeJudgePolling() {
    pollStartedAtRef.current = Date.now();
    setJudgeWaitTimedOut(false);
  }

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
      pollStartedAtRef.current = Date.now();
      setJudgeWaitTimedOut(false);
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
      <div
        className="flex gap-1 rounded-xl border border-border/70 bg-card p-1 shadow-xs lg:hidden"
        role="tablist"
        aria-label="Workspace panels"
      >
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
              "flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-all",
              mobileTab === value
                ? "bg-linear-to-br from-[var(--brand-from)] via-[var(--brand-via)] to-[var(--brand-to)] text-white shadow-sm shadow-indigo-500/25"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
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
          <Card className="overflow-hidden">
            <div
              aria-hidden="true"
              className="h-1 w-full bg-linear-to-r from-[var(--brand-from)] via-[var(--brand-via)] to-[var(--brand-to)]"
            />
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2.5 text-lg">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-500/25">
                  <Code2 className="size-4" aria-hidden="true" />
                </span>
                {problem.title}
              </CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-2 pt-1">
                <StatusBadge status={problem.difficulty} />
                <Badge variant="outline" className="gap-1">
                  <Clock className="size-3" aria-hidden="true" />
                  {problem.timeLimitMs} ms
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <Cpu className="size-3" aria-hidden="true" />
                  {problem.memoryLimitKb} KB
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <Lock className="size-3" aria-hidden="true" />
                  {problem.hiddenTestCount} hidden test
                  {problem.hiddenTestCount === 1 ? "" : "s"}
                </Badge>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {assignment && (
                <div className="rounded-xl border border-primary/20 bg-linear-to-br from-primary/[0.07] via-primary/[0.03] to-transparent p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href={`/student/assignments/${assignment.id}`}
                      className="font-semibold text-foreground hover:text-primary hover:underline"
                    >
                      {assignment.title}
                    </Link>
                    <Badge variant="outline" className="bg-card font-mono">
                      {assignment.lab.code}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">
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
                  <span className="font-medium">Assignment context:</span>
                  {assignmentOptions.map((option) => (
                    <Link
                      key={option.id}
                      href={`/student/problems/${problem.slug}?assignmentId=${option.id}`}
                      className={cn(
                        "rounded-full border px-2.5 py-1 font-medium transition-colors hover:bg-accent",
                        assignment?.id === option.id
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-border/80 bg-card text-muted-foreground",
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
                      className="rounded-full border border-border/80 bg-card px-2.5 py-1 font-medium text-muted-foreground transition-colors hover:bg-accent"
                    >
                      Practice mode
                    </Link>
                  )}
                </div>
              )}

              <div>
                <h3 className="text-[11px] font-semibold tracking-[0.14em] text-primary uppercase">
                  Description
                </h3>
                <p className="mt-2 text-sm leading-7 whitespace-pre-wrap text-foreground/85">
                  {problem.description}
                </p>
              </div>
              {problem.inputFormat && (
                <div className="rounded-xl border border-border/70 bg-muted/25 p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    Input format
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {problem.inputFormat}
                  </p>
                </div>
              )}
              {problem.outputFormat && (
                <div className="rounded-xl border border-border/70 bg-muted/25 p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    Output format
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {problem.outputFormat}
                  </p>
                </div>
              )}
              {problem.constraints && (
                <div className="rounded-xl border border-border/70 bg-muted/25 p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    Constraints
                  </h3>
                  <p className="mt-1.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {problem.constraints}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2.5 text-base">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <ListChecks className="size-4" aria-hidden="true" />
                </span>
                Sample tests
              </CardTitle>
              <CardDescription>
                Visible samples used by Run. Submit also runs hidden tests whose
                details stay hidden.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {problem.testCases.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-muted/25 px-4 py-5 text-xs leading-relaxed text-muted-foreground">
                  No visible sample tests are configured. Use custom input with
                  Run, or submit to run the hidden tests.
                </p>
              ) : (
                problem.testCases.map((testCase) => (
                  <div
                    key={testCase.id}
                    className="rounded-xl border border-border/70 bg-background/50 p-4 text-xs shadow-xs"
                  >
                    <p className="flex items-center gap-2 font-semibold text-foreground">
                      <span className="flex size-5 items-center justify-center rounded-md bg-primary/10 text-[10px] font-semibold text-primary tabular-nums">
                        {testCase.order}
                      </span>
                      Sample {testCase.order}
                    </p>
                    <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                      <ResultOutput label="Input" value={testCase.input} />
                      <ResultOutput
                        label="Expected output"
                        value={testCase.expectedOutput}
                      />
                    </div>
                    {testCase.explanation && (
                      <p className="mt-3 border-t border-border/60 pt-2.5 leading-relaxed text-muted-foreground">
                        {testCase.explanation}
                      </p>
                    )}
                  </div>
                ))
              )}
              {problem.hiddenTestCount > 0 && (
                <p className="flex items-start gap-2 rounded-xl border border-dashed border-border bg-muted/25 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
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
          <span
            className={cn(
              "flex h-20 w-5 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground shadow-xs transition-all group-hover:border-primary/30 group-hover:bg-accent group-hover:text-primary",
              isResizing && "border-primary/40 text-primary",
            )}
          >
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
          <Card className={cn("overflow-hidden", mobileTab === "results" && "hidden lg:flex")}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                <span className="flex items-center gap-2.5">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Code2 className="size-4" aria-hidden="true" />
                  </span>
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
              <div className="overflow-hidden rounded-xl border border-border/80 bg-[#1e1e1e] shadow-card">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#252526] px-3.5 py-2">
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <span className="size-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="size-2.5 rounded-full bg-[#febc2e]" />
                    <span className="size-2.5 rounded-full bg-[#28c840]" />
                  </div>
                  <span className="font-mono text-[11px] text-zinc-400">
                    solution.{getLanguageExtension(language)}
                  </span>
                </div>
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

              <div className="space-y-2 rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <label
                  htmlFor="custom-input"
                  className="text-xs font-semibold text-foreground"
                >
                  Custom input (optional, Run only)
                </label>
                <Textarea
                  id="custom-input"
                  className="min-h-20 bg-card font-mono text-xs"
                  placeholder="Provide stdin for a single custom run. Leave empty to run the visible sample tests."
                  value={customInput}
                  onChange={(event) => setCustomInput(event.target.value)}
                  disabled={busyAction !== null}
                  maxLength={10_000}
                />
                <p className="text-[11px] leading-relaxed text-muted-foreground">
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
                    <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="size-4" aria-hidden="true" />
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
                    <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="size-4" aria-hidden="true" />
                  )}
                  Submit
                </Button>
                {showJudging && (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                    Waiting for the judge to finish…
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className={cn("overflow-hidden", mobileTab === "code" && "hidden lg:flex")}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <ListChecks className="size-4" aria-hidden="true" />
                </span>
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
                <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-muted/20 px-4 py-9 text-center">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-10 left-1/2 size-32 -translate-x-1/2 rounded-full bg-primary/10 blur-2xl"
                  />
                  <span className="relative mb-3 flex size-11 items-center justify-center rounded-2xl border border-border/70 bg-card text-primary shadow-card">
                    <ListChecks className="size-5" aria-hidden="true" />
                  </span>
                  <p className="relative text-sm font-medium text-foreground">
                    No execution results yet.
                  </p>
                  <p className="relative mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
                    Choose Run for sample tests or Submit for a graded
                    evaluation.
                  </p>
                </div>
              ) : (
                <>
                  {showJudging && (
                    <div className="flex items-center gap-2 rounded-xl border border-info/25 bg-info/[0.07] px-3.5 py-2.5 text-sm text-foreground">
                      <LoaderCircle
                        className="size-4 animate-spin text-info"
                        aria-hidden="true"
                      />
                      {activeSubmission.status === "PENDING"
                        ? "Queued for judging…"
                        : "Executing test cases…"}
                    </div>
                  )}

                  {isJudging && judgeWaitTimedOut && (
                    <Alert variant="warning">
                      <TriangleAlert />
                      <AlertDescription className="gap-2">
                        <p className="font-medium text-foreground">
                          The judge hasn&apos;t responded yet.
                        </p>
                        <p className="text-xs">
                          {activeSubmission.status === "PENDING"
                            ? "The submission is still queued. The judge worker or execution service may not be running."
                            : "The submission is still marked as running. The judge worker may have stopped before finishing."}
                        </p>
                        <p className="text-xs">
                          Local development: start the execution stack with{" "}
                          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                            npm run judge:local
                          </code>{" "}
                          and try again.
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={resumeJudgePolling}
                          className="mt-1"
                        >
                          <RefreshCw className="size-3.5" aria-hidden="true" />
                          Check status
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="grid gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-border/70 bg-background/50 p-3.5 shadow-xs">
                      <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                        Verdict
                      </p>
                      <div className="mt-2">
                        <StatusBadge status={activeSubmission.status} />
                      </div>
                    </div>
                    <div className="rounded-xl border border-border/70 bg-background/50 p-3.5 shadow-xs">
                      <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                        Tests
                      </p>
                      <p className="mt-1.5 text-lg font-semibold tracking-tight text-foreground tabular-nums">
                        {activeSubmission.passedTests ?? "—"} /{" "}
                        {activeSubmission.totalTests ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border/70 bg-background/50 p-3.5 shadow-xs">
                      <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                        Time
                      </p>
                      <p className="mt-1.5 text-lg font-semibold tracking-tight text-foreground tabular-nums">
                        {activeSubmission.executionTimeMs !== null
                          ? `${activeSubmission.executionTimeMs} ms`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border/70 bg-background/50 p-3.5 shadow-xs">
                      <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                        Memory
                      </p>
                      <p className="mt-1.5 text-lg font-semibold tracking-tight text-foreground tabular-nums">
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
                            className="rounded-xl border border-border/70 bg-background/50 p-3.5 text-xs shadow-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="flex items-center gap-2 font-semibold text-foreground">
                                <span className="flex size-5 items-center justify-center rounded-md bg-muted text-[10px] font-semibold text-muted-foreground tabular-nums">
                                  {result.order}
                                </span>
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
