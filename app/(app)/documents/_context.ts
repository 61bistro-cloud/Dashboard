import "server-only";
import { redirect } from "next/navigation";
import { requireBusiness } from "@/lib/business";
import { inboxActor } from "@/lib/inbox-access";
import { inboxEnabled } from "@/lib/inbox-domain";
import type { Role } from "@prisma/client";
export async function documentContext(
  roles: Role[] = ["OWNER", "ACCOUNTANT", "STAFF"]
) {
  const business = await requireBusiness();
  if (!inboxEnabled())
    return { business, enabled: false as const, actor: null };
  try {
    return {
      business,
      enabled: true as const,
      actor: await inboxActor(business.id, roles),
    };
  } catch {
    redirect("/");
  }
}
export function documentDate(value: Date | null | undefined, locale: string) {
  return value
    ? new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Bangkok",
      }).format(value)
    : null;
}
