"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Role } from "@prisma/client";
import { NAV_ICONS } from "@/lib/icons";
import {
  workflowGroups,
  workflowGroup,
  workflowHref,
  type NavigationPeriod,
} from "@/lib/workflow-navigation";
import { useUi } from "@/lib/i18n/use-ui";

export function SidebarNav({
  role,
  systemAdmin = false,
  documentInboxEnabled = false,
  period,
}: {
  role: Role;
  systemAdmin?: boolean;
  documentInboxEnabled?: boolean;
  period?: NavigationPeriod;
}) {
  const { ui } = useUi(),
    pathname = usePathname(),
    params = useSearchParams(),
    active = workflowGroup(pathname);
  return (
    <nav aria-label={ui("เมนูหลัก")} className="space-y-1 px-3 py-4">
      {workflowGroups(role, systemAdmin, documentInboxEnabled).map((group) => {
        const Icon = NAV_ICONS[group.iconPath],
          selected = active === group.id;
        return (
          <Link
            key={group.id}
            href={workflowHref(group.href, params, period, pathname)}
            aria-current={selected ? "page" : undefined}
            className={`flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${selected ? "bg-ink font-semibold text-canvas" : "text-muted hover:bg-surface hover:text-ink"}`}
          >
            <Icon
              aria-hidden="true"
              className="h-5 w-5 shrink-0"
              strokeWidth={1.7}
            />
            <span>{ui(group.label)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
