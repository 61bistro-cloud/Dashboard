import Link from "next/link";
import { auth } from "@/auth";
import { getCurrentBusiness } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { getUi } from "@/lib/i18n/server";
import { getFoodstoryCoverage } from "@/lib/foodstory-coverage";
import { salesBusinessDate } from "@/lib/financial-health";
export async function FoodstoryCoverageNotice({
  businessId,
  from,
  to,
}: {
  businessId: number;
  from: string;
  to: string;
}) {
  const session = await auth(),
    business = await getCurrentBusiness();
  if (!session || business?.id !== businessId) return null;
  const today = salesBusinessDate("POS", new Date()),
    end = to < today ? to : today;
  if (end < from) return null;
  const coverage = await getFoodstoryCoverage(prisma, businessId, from, end),
    { ui } = await getUi();
  if (coverage.complete) return null;
  return (
    <aside
      role="status"
      className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
    >
      <p>
        {ui(
          coverage.available
            ? "foodstory.coveragePartial"
            : "foodstory.sourceUnavailable"
        )}
      </p>
      {["OWNER", "ACCOUNTANT"].includes(session.user.role) && (
        <Link
          href="/pos-sales/foodstory"
          className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {ui("foodstory.checkReports")}
        </Link>
      )}
    </aside>
  );
}
