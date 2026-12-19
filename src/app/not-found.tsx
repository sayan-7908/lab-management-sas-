import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center">
      <span className="mb-5 flex size-12 items-center justify-center rounded-xl border bg-card text-muted-foreground shadow-xs">
        <Compass className="size-5" />
      </span>
      <p className="text-xs font-semibold tracking-[0.18em] text-primary uppercase">
        404
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
        Page not found
      </h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
        The page you are looking for does not exist or may have moved. Check the
        address or return to your workspace.
      </p>
      <Button asChild className="mt-6">
        <Link href="/">Go to home</Link>
      </Button>
    </main>
  );
}
