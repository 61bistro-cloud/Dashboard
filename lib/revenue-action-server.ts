import "server-only";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireBusiness } from "@/lib/business";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import { revalidatePath } from "next/cache";
import type { Prisma, Role } from "@prisma/client";
import { createHash, timingSafeEqual } from "node:crypto";
export const REVENUE_VIEWS = [
  "/pos-sales",
  "/pos-sales/foodstory",
  "/bank",
  "/bank/review",
  "/bank/evidence",
  "/",
  "/daily-pl",
  "/monthly-pl",
  "/cost-setup",
  "/closing",
  "/closing-print",
  "/business-advice",
  "/financial-plan",
  "/cash-review",
];
export function checkRevenuePassword(password: string) {
  const expected =
    process.env.APPROVE_PASSWORD || process.env.DELETE_PASSWORD || "Owner123";
  const hash = (s: string) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(hash(password), hash(expected)))
    throw Error("revenue.errPassword");
}
export async function revenueAction<S extends z.ZodType<any>, R>(
  schema: S,
  input: unknown,
  roles: Role[],
  operation: (
    tx: Prisma.TransactionClient,
    data: z.output<S>,
    actor: string
  ) => Promise<R>,
  write = true,
  reportedErrors: readonly string[] = [],
  timeoutMs = 15000
) {
  try {
    const session = await auth();
    if (!session || !roles.includes(session.user.role))
      throw Error("revenue.errAccess");
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw Error("revenue.errInput");
    const data = parsed.data;
    const business = await requireBusiness();
    if (business.id !== data.businessId) throw Error("revenue.errBusiness");
    const value = await prisma.$transaction(
      async (tx) => {
        const actor = await tx.user.findUnique({
          where: { id: session.user.id },
          select: { id: true, email: true, role: true },
        });
        if (!actor || !roles.includes(actor.role))
          throw Error("revenue.errAccess");
        const owned = await tx.business.findFirst({
          where: {
            id: business.id,
            active: true,
            ...(isSystemAdmin(actor)
              ? {}
              : { users: { some: { userId: actor.id } } }),
          },
          select: { id: true },
        });
        if (!owned) throw Error("revenue.errAccess");
        if (write)
          await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${business.id} FOR UPDATE`;
        // Re-read role/membership after the lock: a stale page cannot grant itself access.
        const active = await tx.user.findUnique({
          where: { id: actor.id },
          select: { role: true },
        });
        if (!active || !roles.includes(active.role))
          throw Error("revenue.errAccess");
        return operation(tx, data, actor.id);
      },
      {
        isolationLevel: "Serializable",
        timeout: Math.min(60000, Math.max(15000, timeoutMs)),
      }
    );
    if (write) for (const view of REVENUE_VIEWS) revalidatePath(view);
    return { ok: true as const, value };
  } catch (error) {
    const e = (error && typeof error === "object" ? error : {}) as {
      message?: string;
      code?: string;
    };
    const safeCode = typeof e.message === "string" ? e.message : "";
    const message =
      e.code === "P2034" || e.code === "P2002"
        ? "revenue.errStale"
        : e.code === "P2021"
          ? "revenue.errUnavailable"
          : safeCode.startsWith("revenue.err") ||
              reportedErrors.includes(safeCode)
            ? safeCode
            : "revenue.errSave";
    return { ok: false as const, message };
  }
}
