import type { ReactNode } from "react";
import {
  Activity,
  Code2,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Brand } from "@/components/layout/brand";
import { ThemeToggle } from "@/components/layout/theme-toggle";

const HIGHLIGHTS = [
  {
    icon: Code2,
    title: "Isolated code judging",
    description:
      "Run and submit solutions in a sandbox with sample and hidden test feedback.",
  },
  {
    icon: Activity,
    title: "Live progress and grades",
    description:
      "Follow assignments, submissions, evaluations, and analytics in one place.",
  },
  {
    icon: Trophy,
    title: "Leaderboards and reports",
    description:
      "Role-aware insights for students, teachers, and college administrators.",
  },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-shell relative flex min-h-screen flex-col lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <aside className="bg-hero-gradient relative hidden overflow-hidden p-10 text-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:justify-between xl:p-14">
        <div
          aria-hidden="true"
          className="bg-grid-light pointer-events-none absolute inset-0 opacity-50 [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_75%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -right-20 size-96 rounded-full bg-fuchsia-400/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-20 size-96 rounded-full bg-sky-400/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/3 -right-20 size-72 rounded-full border border-white/10"
        />

        <div className="relative flex items-center justify-between">
          <Brand href="/" inverse />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-medium text-indigo-50 backdrop-blur-sm">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Secure college workspace
          </span>
        </div>

        <div className="relative max-w-lg py-10">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold tracking-[0.16em] text-indigo-100 uppercase backdrop-blur-sm">
            <Sparkles className="size-3.5" aria-hidden="true" />
            Lab workspace
          </span>
          <p className="mt-5 text-4xl leading-[1.12] font-semibold tracking-tight text-balance text-white xl:text-[42px]">
            Where code practice meets classroom clarity.
          </p>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-indigo-100/90">
            One workspace for coding labs, assignments, evaluation, and
            analytics — built for students, teachers, and college
            administrators.
          </p>

          <ul className="mt-9 space-y-4">
            {HIGHLIGHTS.map((item) => (
              <li key={item.title} className="flex gap-3.5">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-white backdrop-blur-sm">
                  <item.icon className="size-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-indigo-100/85">
                    {item.description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative flex items-center justify-between text-xs text-indigo-100/80">
          <span>College Code Hub</span>
          <span>Role-based access · Encrypted sessions</span>
        </div>
      </aside>

      <div className="relative flex min-h-screen flex-col">
        <header className="flex items-center justify-between px-5 py-5 sm:px-8 lg:justify-end lg:px-10">
          <Brand href="/" className="lg:hidden" />
          <ThemeToggle />
        </header>

        <main className="flex flex-1 items-start justify-center px-4 pt-2 pb-10 sm:items-center sm:px-6 lg:px-10">
          <div className="w-full max-w-md">{children}</div>
        </main>

        <footer className="px-6 pb-6 text-center text-xs text-muted-foreground">
          College Code Hub · Secure lab workspace
        </footer>
      </div>
    </div>
  );
}
