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

export function MobileBottomNav({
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
    <nav
      aria-label={ui("mobile.navigation")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-canvas pb-safe md:hidden print:hidden"
    >
      <div className="mx-auto flex h-16 max-w-lg">
        {workflowGroups(role, systemAdmin, documentInboxEnabled).map(
          (group) => {
            const Icon = NAV_ICONS[group.iconPath],
              selected = active === group.id;
            return (
              <Link
                key={group.id}
                href={workflowHref(group.href, params, period, pathname)}
                aria-current={selected ? "page" : undefined}
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] focus-visible:outline-2 focus-visible:outline-offset-[-4px] ${selected ? "font-semibold text-accent" : "text-muted"}`}
              >
                <Icon
                  aria-hidden="true"
                  className="h-5 w-5"
                  strokeWidth={selected ? 2 : 1.6}
                />
                <span>{ui(group.label)}</span>
              </Link>
            );
          }
        )}
      </div>
    </nav>
  );
}
