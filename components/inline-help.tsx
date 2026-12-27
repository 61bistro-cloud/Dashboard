import type { ReactNode } from "react";
import { ChevronDown, CircleHelp } from "lucide-react";

/** Contextual guidance stays close to the task without occupying the page. */
export function InlineHelp({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="group/inline-help rounded-input border border-hairline bg-surface/40">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-details-marker]:hidden">
        <CircleHelp
          className="h-4 w-4 shrink-0 text-muted"
          strokeWidth={1.75}
        />
        <span className="min-w-0 flex-1">{title}</span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-muted transition-transform group-open/inline-help:rotate-180"
          strokeWidth={1.75}
        />
      </summary>
      <div className="border-t border-hairline px-4 py-3 text-sm leading-relaxed text-muted">
        {children}
      </div>
    </details>
  );
}
