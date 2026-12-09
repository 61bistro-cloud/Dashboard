"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Role } from "@prisma/client";
import {
  LayoutDashboard,
  ReceiptText,
  Settings2,
  ChartNoAxesCombined,
} from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";

export function MobileBottomNav({ role }: { role: Role }) {
  const { ui } = useUi();
  const pathname = usePathname();
  const params = useSearchParams();
  const month = params.get("month");
  const suffix = month && /^\d+$/.test(month) ? `?month=${month}` : "";
  const reports = ["/daily-pl", "/monthly-pl", "/business-advice", "/closing"];
  const canManageCosts = role === "OWNER" || role === "ACCOUNTANT";
  const items = [
    {
      href: "/",
      label: "mobile.overview",
      Icon: LayoutDashboard,
      active: pathname === "/",
    },
    {
      href: "/pos-sales",
      label: "mobile.sales",
      Icon: ReceiptText,
      active: pathname.startsWith("/pos-sales"),
    },
    ...(canManageCosts
      ? [
          {
            href: "/cost-setup",
            label: "mobile.costs",
            Icon: Settings2,
            active: pathname.startsWith("/cost-setup"),
          },
        ]
      : []),
    {
      href: canManageCosts ? "/monthly-pl" : "/daily-pl",
      label: "mobile.reports",
      Icon: ChartNoAxesCombined,
      active: reports.some(
        (p) => pathname === p || pathname.startsWith(p + "/")
      ),
    },
  ];
  return (
    <nav
      aria-label={ui("mobile.navigation")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-canvas pb-safe md:hidden print:hidden"
    >
      <div className="mx-auto flex h-16 max-w-lg">
        {items.map(({ href, label, Icon, active }) => (
          <Link
            key={href}
            href={href + (href === "/monthly-pl" ? "" : suffix)}
            aria-current={active ? "page" : undefined}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] focus-visible:outline-2 focus-visible:outline-offset-[-4px] ${active ? "font-semibold text-accent" : "text-muted"}`}
          >
            <Icon className="h-5 w-5" strokeWidth={active ? 2 : 1.6} />
            <span>{ui(label)}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
