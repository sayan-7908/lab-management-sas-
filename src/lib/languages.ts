export const SUPPORTED_LANGUAGES = [
  "PYTHON",
  "C",
  "CPP",
  "JAVA",
  "JAVASCRIPT",
] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const LANGUAGE_META: Record<
  SupportedLanguage,
  { label: string; monacoLanguage: string; starterCode: string }
> = {
  PYTHON: {
    label: "Python",
    monacoLanguage: "python",
    starterCode: "# Read input from stdin and write output to stdout\n",
  },
  C: {
    label: "C",
    monacoLanguage: "c",
    starterCode:
      "#include <stdio.h>\n\nint main(void) {\n    // Write your solution here\n    return 0;\n}\n",
  },
  CPP: {
    label: "C++",
    monacoLanguage: "cpp",
    starterCode:
      "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
  },
  JAVA: {
    label: "Java",
    monacoLanguage: "java",
    starterCode:
      "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}\n",
  },
  JAVASCRIPT: {
    label: "JavaScript",
    monacoLanguage: "javascript",
    starterCode:
      "// Read input from stdin and write output to stdout\n",
  },
};

export function isSupportedLanguage(value: string): value is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

export function getLanguageLabel(language: string): string {
  return isSupportedLanguage(language)
    ? LANGUAGE_META[language].label
    : language;
}

export function getMonacoLanguage(language: string): string {
  return isSupportedLanguage(language)
    ? LANGUAGE_META[language].monacoLanguage
    : "plaintext";
}

export function getDefaultStarterCode(language: string): string {
  return isSupportedLanguage(language)
    ? LANGUAGE_META[language].starterCode
    : "";
}
