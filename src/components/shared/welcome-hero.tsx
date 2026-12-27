import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function WelcomeHero({
  eyebrow,
  title,
  description,
  icon: Icon,
  actions,
  chips,
}: {
  eyebrow: string;
  title: string;
  description: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  chips?: ReactNode;
}) {
  return (
    <section className="relative isolate overflow-hidden rounded-3xl bg-hero-gradient p-6 text-white shadow-xl shadow-indigo-950/20 sm:p-8">
      <div
        aria-hidden="true"
        className="bg-grid-light pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_72%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-12 size-72 rounded-full bg-fuchsia-400/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 left-1/3 size-72 rounded-full bg-sky-400/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-10 hidden size-40 -translate-y-1/2 rounded-full border border-white/10 lg:block"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 hidden size-64 -translate-y-1/2 rounded-full border border-white/[0.07] lg:block"
      />

      <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 max-w-2xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold tracking-[0.15em] text-indigo-50 uppercase backdrop-blur-sm">
            {Icon && <Icon className="size-3.5" aria-hidden="true" />}
            {eyebrow}
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-balance text-white sm:text-3xl">
            {title}
          </h1>
          <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-indigo-100/90">
            {description}
          </p>
          {chips && (
            <div className="mt-5 flex flex-wrap items-center gap-2">{chips}</div>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
      </div>
    </section>
  );
}

export function HeroChip({
  icon: Icon,
  children,
}: {
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
      {Icon && <Icon className="size-3.5 text-indigo-100" aria-hidden="true" />}
      {children}
    </span>
  );
}
