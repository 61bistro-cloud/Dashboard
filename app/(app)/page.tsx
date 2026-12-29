import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { getUi } from "@/lib/i18n/server";
import {
  getWorkflowOverview,
  type WorkflowQuery,
} from "@/lib/workflow-overview";
import { WorkflowOverviewView } from "@/components/workflow-overview";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<WorkflowQuery>;
}) {
  const session = await auth();
  if (!session) redirect("/sign-in");
  const { ui } = await getUi(),
    business = await getCurrentBusiness();
  if (!business)
    return (
      <p className="p-6">
        {ui(
          "คุณยังไม่ได้รับสิทธิ์เข้าถึงธุรกิจใดๆ — ติดต่อเจ้าของร้านเพื่อขอสิทธิ์"
        )}
      </p>
    );
  const months = await prisma.fiscalMonth.findMany({
    include: { year: true },
    orderBy: [{ calendarYear: "asc" }, { calendarMonth: "asc" }],
  });
  const data = await getWorkflowOverview(
    business.id,
    session.user.role,
    months,
    await searchParams
  );
  if (!data)
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-6">
        <h1 className="text-xl font-semibold">{business.name}</h1>
        <p role="status">{ui("workflow.periodUnavailable")}</p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-pill border border-hairline px-4 py-2 text-sm"
        >
          {ui("workflow.backToday")}
        </Link>
      </div>
    );
  return (
    <WorkflowOverviewView
      businessName={business.name}
      data={data}
      months={months}
      owner={session.user.role === "OWNER"}
    />
  );
}
