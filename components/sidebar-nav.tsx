"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { usePathname } from "next/navigation";
import type { Role } from "@prisma/client";
import { NAV_ITEMS, type NavItem } from "@/lib/rbac";
import { useUi } from "@/lib/i18n/use-ui";
import { LanguageSwitcher } from "./language-switcher";

const REPORT_PATHS = new Set(["/", "/daily-pl", "/monthly-pl"]);
const RECORD_PATHS = new Set(["/pos-sales", "/cost-setup"]);

export function SidebarNav({
  role,
  systemAdmin = false,
  documentInboxEnabled = false,
}: {
  role: Role;
  systemAdmin?: boolean;
  documentInboxEnabled?: boolean;
}) {
  const { ui } = useUi();
  const pathname = usePathname();
  const items = NAV_ITEMS.filter(
    (item) =>
      item.roles.includes(role) &&
      (!item.systemAdminOnly || systemAdmin) &&
      (!item.inboxOnly || documentInboxEnabled)
  );
  const active = (item: NavItem) =>
    item.href === "/"
      ? pathname === "/"
      : (pathname === item.href || pathname.startsWith(item.href + "/")) &&
        !items.some(
          (other) =>
            other.href !== item.href &&
            other.href.startsWith(item.href + "/") &&
            (pathname === other.href || pathname.startsWith(other.href + "/"))
        );
  const sections = [
    {
      label: "ภาพรวมและรายงาน",
      items: items.filter((item) => REPORT_PATHS.has(item.href)),
    },
    {
      label: "mobile.records",
      items: items.filter((item) => RECORD_PATHS.has(item.href)),
    },
    {
      label: "mobile.moreTools",
      collapsible: true,
      items: items.filter(
        (item) =>
          !REPORT_PATHS.has(item.href) &&
          !RECORD_PATHS.has(item.href) &&
          (!item.href.startsWith("/admin/") || item.href === "/admin/google")
      ),
    },
    {
      label: "จัดการระบบ",
      items: items.filter(
        (item) =>
          item.href.startsWith("/admin/") && item.href !== "/admin/google"
      ),
    },
  ];
  const links = (entries: NavItem[]) => (
    <div className="space-y-0.5 pt-1.5">
      {entries.map((item) => {
        const Icon = item.icon;
        const selected = active(item);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={selected ? "page" : undefined}
            className={
              "group mx-2 flex min-h-11 items-center gap-3 rounded-r-lg border-l-2 px-3 py-2.5 text-sm leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 " +
              (selected
                ? "border-accent bg-accent/5 font-medium text-accent"
                : "border-transparent text-ink/80 hover:bg-surface hover:text-ink")
            }
          >
            <Icon
              className={
                "h-[18px] w-[18px] shrink-0 " +
                (selected ? "text-accent" : "text-muted group-hover:text-ink")
              }
              strokeWidth={1.6}
            />
            <span className="min-w-0 break-words">{ui(item.label)}</span>
          </Link>
        );
      })}
    </div>
  );
  return (
    <nav aria-label={ui("เมนูหลัก")} className="pb-3">
      <LanguageSwitcher />
      {sections
        .filter((section) => section.items.length > 0)
        .map((section) => (
          <section
            key={section.label}
            aria-label={ui(section.label)}
            className="pb-2"
          >
            {section.collapsible ? (
              <details
                key={pathname}
                open={section.items.some(active)}
                className="group/tools"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 border-y border-hairline-soft bg-surface px-5 py-2 text-xs font-medium text-muted [&::-webkit-details-marker]:hidden">
                  {ui(section.label)}
                  <ChevronDown className="h-4 w-4 transition-transform group-open/tools:rotate-180" />
                </summary>
                {links(section.items)}
              </details>
            ) : (
              <>
                <h2 className="border-y border-hairline-soft bg-surface px-5 py-2 text-[11px] font-medium leading-5 text-muted">
                  {ui(section.label)}
                </h2>
                {links(section.items)}
              </>
            )}
          </section>
        ))}
    </nav>
  );
}
