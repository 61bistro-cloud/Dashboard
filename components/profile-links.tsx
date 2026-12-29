"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Role } from "@prisma/client";
import {
  profileDestinations,
  workflowHref,
  type NavigationPeriod,
} from "@/lib/workflow-navigation";
import { useUi } from "@/lib/i18n/use-ui";
import { LanguageSwitcher } from "./language-switcher";

export function ProfileLinks({
  role,
  systemAdmin = false,
  period,
}: {
  role: Role;
  systemAdmin?: boolean;
  period?: NavigationPeriod;
}) {
  const { ui } = useUi(),
    pathname = usePathname(),
    params = useSearchParams();
  return (
    <>
      <nav aria-label={ui("workflow.settings")} className="space-y-1">
        {profileDestinations(role, systemAdmin).map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={workflowHref(item.href, params, period, pathname)}
              aria-current={pathname === item.href ? "page" : undefined}
              className="flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-surface focus-visible:outline-2"
            >
              <Icon className="h-4 w-4 shrink-0" />
              {ui(item.label)}
            </Link>
          );
        })}
      </nav>
      <LanguageSwitcher />
    </>
  );
}
