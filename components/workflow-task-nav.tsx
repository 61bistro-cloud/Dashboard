"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Role } from "@prisma/client";
import {
  workflowGroup,
  workflowTasks,
  workflowHref,
  type NavigationPeriod,
} from "@/lib/workflow-navigation";
import { useUi } from "@/lib/i18n/use-ui";

export function WorkflowTaskNav({
  role,
  systemAdmin = false,
  documentInboxEnabled = false,
  period,
}: {
  role: Role;
  systemAdmin?: boolean;
  documentInboxEnabled?: boolean;
  period: NavigationPeriod;
}) {
  const pathname = usePathname(),
    params = useSearchParams(),
    { ui } = useUi(),
    group = workflowGroup(pathname);
  if (!group || group === "overview") return null;
  const tasks = workflowTasks(group, role, systemAdmin, documentInboxEnabled);
  return (
    <nav
      aria-label={ui("workflow.tasks")}
      className="border-b border-hairline bg-canvas px-4 sm:px-6 lg:px-8 print:hidden"
    >
      <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto py-2">
        {tasks.map((task) => {
          const selected =
            (pathname === task.href || pathname.startsWith(task.href + "/")) &&
            !tasks.some(
              (other) =>
                other.href !== task.href &&
                other.href.startsWith(task.href + "/") &&
                (pathname === other.href ||
                  pathname.startsWith(other.href + "/"))
            );
          return (
            <Link
              key={task.href}
              href={workflowHref(task.href, params, period, pathname)}
              aria-current={selected ? "page" : undefined}
              className={`inline-flex min-h-11 shrink-0 items-center rounded-pill px-4 py-2 text-sm focus-visible:outline-2 ${selected ? "bg-ink font-medium text-canvas" : "text-muted hover:bg-surface"}`}
            >
              {ui(task.label)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
