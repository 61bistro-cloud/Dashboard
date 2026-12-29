import type { Role } from "@prisma/client";
import { NAV_ITEMS, canAccess } from "@/lib/rbac";

export type WorkflowGroup = "overview" | "money" | "costs" | "reports";
export type NavigationPeriod = {
  months: {
    id: number;
    calendarYear: number;
    calendarMonth: number;
    yearBE: number;
  }[];
  defaultMonthId: number | null;
  today: string;
};
const TASKS = [
  { group: "overview", href: "/", label: "workflow.overview" },
  { group: "money", href: "/pos-sales", label: "workflow.sales" },
  { group: "money", href: "/bank", label: "workflow.checkTransfers" },
  { group: "money", href: "/bank/evidence", label: "workflow.matchEvidence" },
  { group: "money", href: "/daily-recon", label: "workflow.checkPosPayments" },
  { group: "money", href: "/cash-review", label: "workflow.reviewCash" },
  {
    group: "money",
    href: "/documents",
    label: "workflow.documents",
    inboxOnly: true,
  },
  { group: "costs", href: "/cost-setup", label: "workflow.actualCosts" },
  { group: "costs", href: "/financial-plan", label: "workflow.planTargets" },
  { group: "reports", href: "/daily-pl", label: "workflow.dailyReport" },
  { group: "reports", href: "/monthly-pl", label: "workflow.monthlyReport" },
  { group: "reports", href: "/closing", label: "workflow.closing" },
  { group: "reports", href: "/business-advice", label: "workflow.advice" },
] as const;
export const WORKFLOW_GROUPS = [
  { id: "overview", label: "workflow.overview", iconPath: "/" },
  { id: "money", label: "workflow.money", iconPath: "/pos-sales" },
  { id: "costs", label: "workflow.costs", iconPath: "/cost-setup" },
  { id: "reports", label: "workflow.reports", iconPath: "/monthly-pl" },
] as const;
export function workflowGroup(pathname: string): WorkflowGroup | null {
  const found = [...TASKS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((t) =>
      t.href === "/"
        ? pathname === "/"
        : pathname === t.href || pathname.startsWith(t.href + "/")
    );
  return found?.group ?? null;
}
export function workflowTasks(
  group: WorkflowGroup,
  role: Role,
  systemAdmin = false,
  documentInboxEnabled = false
) {
  return TASKS.filter(
    (t) =>
      t.group === group &&
      canAccess(t.href, role, systemAdmin) &&
      (!("inboxOnly" in t) || documentInboxEnabled)
  );
}
export function workflowGroups(
  role: Role,
  systemAdmin = false,
  documentInboxEnabled = false
) {
  return WORKFLOW_GROUPS.flatMap((group) => {
    const tasks = workflowTasks(
      group.id,
      role,
      systemAdmin,
      documentInboxEnabled
    );
    return tasks.length ? [{ ...group, href: tasks[0].href }] : [];
  });
}
export function profileDestinations(role: Role, systemAdmin = false) {
  return NAV_ITEMS.filter(
    (item) =>
      item.href.startsWith("/admin/") && canAccess(item.href, role, systemAdmin)
  );
}
type Params = Pick<URLSearchParams, "get">;
function periodMonth(
  params: Params,
  period: NavigationPeriod | undefined,
  pathname: string
) {
  if (!period) return null;
  let requested = period.months.find(
    (m) => String(m.id) === params.get("month")
  );
  const year = params.get("year"),
    mode = params.get("period");
  if (pathname === "/monthly-pl" && year && /^\d{4}$/.test(year)) {
    const options = period.months.filter(
      (m) => (mode === "calendar" ? m.calendarYear : m.yearBE) === Number(year)
    );
    if (!requested || !options.some((m) => m.id === requested!.id))
      requested =
        options.find((m) => m.id === period.defaultMonthId) ??
        [...options].sort(
          (a, b) =>
            a.calendarYear * 12 +
            a.calendarMonth -
            b.calendarYear * 12 -
            b.calendarMonth
        )[0];
  }
  if (requested) return requested;
  if (pathname === "/cash-review")
    return (
      period.months.find(
        (m) =>
          `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
          period.today.slice(0, 7)
      ) ?? null
    );
  if (pathname === "/financial-plan")
    return (
      [...period.months]
        .sort(
          (a, b) =>
            a.calendarYear * 12 +
            a.calendarMonth -
            b.calendarYear * 12 -
            b.calendarMonth
        )
        .find(
          (m) =>
            `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` >
            period.today.slice(0, 7)
        ) ??
      period.months.find((m) => m.id === period.defaultMonthId) ??
      null
    );
  return period.months.find((m) => m.id === period.defaultMonthId) ?? null;
}
/** Carry only public period context, never arbitrary OAuth, file or account
 * parameters. Monthly reports retain their existing fiscal/calendar year rules. */
export function workflowHref(
  href: string,
  params: Params,
  period?: NavigationPeriod,
  pathname = "/"
) {
  const [path, query = ""] = href.split("?"),
    next = new URLSearchParams(query),
    month = periodMonth(params, period, pathname);
  if (path === "/monthly-pl" && month) {
    const mode = params.get("period") === "fiscal" ? "fiscal" : "calendar";
    next.set("month", String(month.id));
    next.set("period", mode);
    next.set(
      "year",
      String(mode === "calendar" ? month.calendarYear : month.yearBE)
    );
  } else {
    if (month) next.set("month", String(month.id));
    else if (/^[1-9]\d*$/.test(params.get("month") ?? ""))
      next.set("month", params.get("month")!);
    if (path === "/") {
      const view = params.get("view");
      if (view === "today" || view === "month") next.set("view", view);
      const date = params.get("date");
      if (
        date &&
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        (!month ||
          date.startsWith(
            `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}-`
          ))
      )
        next.set("date", date);
    }
  }
  return path + (next.size ? "?" + next.toString() : "");
}
