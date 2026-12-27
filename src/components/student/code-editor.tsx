"use client";

import * as React from "react";
import Editor, { loader, type EditorProps } from "@monaco-editor/react";
import * as monaco from "monaco-editor";

// Serve Monaco from the app bundle instead of the default jsDelivr CDN so the
// editor's scripts, styles, fonts, and workers all stay same-origin under CSP.
self.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === "javascript" || label === "typescript") {
      return new Worker(
        new URL("./monaco-typescript.worker.ts", import.meta.url),
        { type: "module" },
      );
    }
    return new Worker(new URL("./monaco-editor.worker.ts", import.meta.url), {
      type: "module",
    });
  },
};

loader.config({ monaco });

export default function CodeEditor(props: EditorProps) {
  return <Editor {...props} />;
}
