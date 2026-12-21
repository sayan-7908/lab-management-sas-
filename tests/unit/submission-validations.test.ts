import { describe, expect, it } from "vitest";
import {
  SUPPORTED_LANGUAGES,
  getDefaultStarterCode,
  getLanguageLabel,
  getMonacoLanguage,
  isSupportedLanguage,
} from "@/lib/languages";
import {
  studentProblemDetailQuerySchema,
  studentProblemListQuerySchema,
  studentRunSchema,
  studentSubmissionListQuerySchema,
  studentSubmitSchema,
} from "@/lib/validations/submissions";

const PROBLEM_ID = "11111111-1111-4111-8111-111111111111";
const ASSIGNMENT_ID = "22222222-2222-4222-8222-222222222222";

describe("language metadata", () => {
  it("exposes metadata and starter code for every supported language", () => {
    expect(SUPPORTED_LANGUAGES).toEqual([
      "PYTHON",
      "C",
      "CPP",
      "JAVA",
      "JAVASCRIPT",
    ]);
    for (const language of SUPPORTED_LANGUAGES) {
      expect(isSupportedLanguage(language)).toBe(true);
      expect(getLanguageLabel(language).length).toBeGreaterThan(0);
      expect(getDefaultStarterCode(language).length).toBeGreaterThan(0);
      expect(getMonacoLanguage(language)).not.toBe("plaintext");
    }
    expect(isSupportedLanguage("RUST")).toBe(false);
    expect(getLanguageLabel("RUST")).toBe("RUST");
    expect(getMonacoLanguage("RUST")).toBe("plaintext");
    expect(getDefaultStarterCode("RUST")).toBe("");
  });
});

describe("student submission validation schemas", () => {
  it("validates run requests with optional custom input", () => {
    const parsed = studentRunSchema.parse({
      problemId: PROBLEM_ID,
      assignmentId: ASSIGNMENT_ID,
      language: "PYTHON",
      sourceCode: "print(input())",
      customInput: "hello\n",
    });
    expect(parsed).toMatchObject({
      problemId: PROBLEM_ID,
      assignmentId: ASSIGNMENT_ID,
      language: "PYTHON",
      customInput: "hello\n",
    });

    const withoutOptionals = studentRunSchema.parse({
      problemId: PROBLEM_ID,
      language: "CPP",
      sourceCode: "int main(){}",
    });
    expect(withoutOptionals.assignmentId ?? null).toBeNull();
    expect(withoutOptionals.customInput ?? null).toBeNull();
  });

  it("rejects unsupported languages, blank source, oversized input, and bad ids", () => {
    expect(
      studentSubmitSchema.safeParse({
        problemId: PROBLEM_ID,
        language: "RUST",
        sourceCode: "fn main() {}",
      }).success,
    ).toBe(false);
    expect(
      studentSubmitSchema.safeParse({
        problemId: PROBLEM_ID,
        language: "PYTHON",
        sourceCode: "   \n\t ",
      }).success,
    ).toBe(false);
    expect(
      studentSubmitSchema.safeParse({
        problemId: PROBLEM_ID,
        language: "PYTHON",
        sourceCode: "x".repeat(200_001),
      }).success,
    ).toBe(false);
    expect(
      studentRunSchema.safeParse({
        problemId: "not-a-uuid",
        language: "PYTHON",
        sourceCode: "print(1)",
      }).success,
    ).toBe(false);
    expect(
      studentRunSchema.safeParse({
        problemId: PROBLEM_ID,
        language: "PYTHON",
        sourceCode: "print(1)",
        customInput: "x".repeat(100_001),
      }).success,
    ).toBe(false);
    expect(
      studentRunSchema.safeParse({
        problemId: PROBLEM_ID,
        language: "PYTHON",
        sourceCode: "print(1)",
        customInput: 123,
      }).success,
    ).toBe(false);
  });

  it("applies defaults to list and problem queries", () => {
    expect(studentProblemListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      solved: "all",
    });
    expect(
      studentProblemListQuerySchema.parse({
        page: "2",
        difficulty: "HARD",
        solved: "unsolved",
        q: "  sum ",
      }),
    ).toEqual({
      page: 2,
      pageSize: 20,
      difficulty: "HARD",
      solved: "unsolved",
      q: "sum",
    });
    expect(studentSubmissionListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      kind: "all",
    });
    expect(
      studentSubmissionListQuerySchema.parse({
        kind: "runs",
        status: "ACCEPTED",
        pageSize: "50",
      }),
    ).toEqual({
      page: 1,
      pageSize: 50,
      kind: "runs",
      status: "ACCEPTED",
    });
    expect(
      studentSubmissionListQuerySchema.safeParse({ status: "BOGUS" }).success,
    ).toBe(false);
    expect(studentProblemDetailQuerySchema.parse({ assignmentId: ASSIGNMENT_ID })).toEqual({
      assignmentId: ASSIGNMENT_ID,
    });
  });
});
