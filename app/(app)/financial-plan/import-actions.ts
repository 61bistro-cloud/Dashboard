"use server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireBusiness } from "@/lib/business";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import {
  MAX_PLAN_IMPORT_BYTES,
  parseFinancialPlanFile,
  type PlanImportResult,
} from "@/lib/financial-plan-import";

/** Read-only preview; publishing uses the separate versioned save action. */
export async function previewFinancialPlanFile(
  businessId: number,
  form: FormData
): Promise<PlanImportResult> {
  const session = await auth();
  if (!session || !["OWNER", "ACCOUNTANT"].includes(session.user.role))
    return { ok: false, message: "finance.errAccess" };
  if (!Number.isSafeInteger(businessId) || businessId <= 0)
    return { ok: false, message: "finance.errAccess" };
  const business = await requireBusiness();
  if (business.id !== businessId)
    return { ok: false, message: "finance.errAccess" };
  const actor = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, role: true },
  });
  if (!actor || !["OWNER", "ACCOUNTANT"].includes(actor.role))
    return { ok: false, message: "finance.errAccess" };
  const active = await prisma.business.findFirst({
    where: {
      id: businessId,
      active: true,
      ...(isSystemAdmin(actor)
        ? {}
        : { users: { some: { userId: actor.id } } }),
    },
    select: { id: true },
  });
  if (!active) return { ok: false, message: "finance.errAccess" };
  const file = form.get("file");
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > MAX_PLAN_IMPORT_BYTES
  )
    return { ok: false, message: "finance.importSize" };
  return parseFinancialPlanFile(Buffer.from(await file.arrayBuffer()));
}
