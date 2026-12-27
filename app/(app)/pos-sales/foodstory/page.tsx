import Link from "next/link";
import { redirect } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { auth } from "@/auth";
import { requireBusiness } from "@/lib/business";
import { getUi } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { bankDate } from "@/lib/revenue";
import { readFoodstorySettings } from "./actions";
import { FoodstorySettingsPanel } from "./settings-panel";
export const maxDuration = 300;
export default async function FoodstorySettingsPage() {
  const session = await auth();
  if (!session) redirect("/sign-in");
  if (!["OWNER", "ACCOUNTANT"].includes(session.user.role))
    redirect("/pos-sales");
  const business = await requireBusiness(),
    { ui } = await getUi(),
    result = await readFoodstorySettings({ businessId: business.id });
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
      <Link
        href="/pos-sales"
        className="inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-4"
      >
        {ui("foodstory.backSales")}
      </Link>
      <PageHeader
        icon={RefreshCw}
        title={ui("foodstory.title")}
        description={ui("foodstory.subtitle")}
      />
      <FoodstorySettingsPanel
        key={business.id}
        businessId={business.id}
        owner={session.user.role === "OWNER"}
        today={bankDate(new Date())}
        initial={result.ok ? result.value : null}
        initialError={result.ok ? null : result.message}
      />
    </div>
  );
}
