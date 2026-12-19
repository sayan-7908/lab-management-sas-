import type { ReactNode } from "react";
import { Brand } from "@/components/layout/brand";
import { ThemeToggle } from "@/components/layout/theme-toggle";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-gradient-to-b from-primary/12 via-primary/4 to-transparent"
      />
      <div
        aria-hidden="true"
        className="bg-dot-grid pointer-events-none absolute inset-0 opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_65%)]"
      />

      <header className="relative z-10 flex items-center justify-between px-5 py-5 sm:px-8">
        <Brand href="/" />
        <ThemeToggle />
      </header>

      <main className="relative z-10 flex flex-1 items-start justify-center px-4 pt-4 pb-12 sm:items-center sm:px-6 sm:pt-0">
        <div className="w-full max-w-md">{children}</div>
      </main>

      <footer className="relative z-10 px-6 pb-6 text-center text-xs text-muted-foreground">
        College Code Hub · Secure lab workspace
      </footer>
    </div>
  );
}
