import { redirect } from "next/navigation";

/** Retire the summary without deleting imported reports or financial records. */
export default async function RetiredGrabPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const { month } = await searchParams;
  redirect(month && /^\d+$/.test(month) ? `/bank?month=${month}` : "/bank");
}
