import "server-only";
import { auth } from "@/auth";
import { requireBusiness } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import { inboxEnabled } from "@/lib/inbox-domain";
import type { Prisma, Role } from "@prisma/client";
export async function inboxActor(
  renderedBusinessId: number,
  roles: Role[] = ["OWNER", "ACCOUNTANT", "STAFF"],
  tx: Prisma.TransactionClient = prisma
) {
  if (!inboxEnabled()) throw Error("inbox.errDisabled");
  const session = await auth();
  if (!session) throw Error("inbox.errAccess");
  const current = await requireBusiness();
  if (current.id !== renderedBusinessId) throw Error("inbox.errBusiness");
  const actor = await tx.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, email: true },
  });
  if (!actor || !roles.includes(actor.role)) throw Error("inbox.errAccess");
  const business = await tx.business.findFirst({
    where: {
      id: renderedBusinessId,
      active: true,
      ...(isSystemAdmin(actor)
        ? {}
        : { users: { some: { userId: actor.id } } }),
    },
    select: { id: true },
  });
  if (!business) throw Error("inbox.errAccess");
  return actor;
}
export async function inboxWrite<T>(
  businessId: number,
  roles: Role[],
  operation: (
    tx: Prisma.TransactionClient,
    actor: { id: string; role: Role }
  ) => Promise<T>
) {
  await inboxActor(businessId, roles);
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${businessId} FOR UPDATE`;
      const actor = await inboxActor(businessId, roles, tx);
      return operation(tx, actor);
    },
    { isolationLevel: "Serializable", timeout: 15000 }
  );
}
export async function inboxLineUser(
  tx: Prisma.TransactionClient,
  businessId: number,
  grantId: string
) {
  const grant = await tx.lineInboxGrant.findFirst({
    where: {
      businessId,
      id: grantId,
      type: "USER",
      approved: true,
      revokedAt: null,
    },
  });
  if (!grant?.webUserId) return null;
  const member = await tx.userBusiness.findUnique({
    where: { userId_businessId: { userId: grant.webUserId, businessId } },
    include: {
      user: { select: { role: true } },
      business: { select: { active: true } },
    },
  });
  return member?.business.active ? { grant, role: member.user.role } : null;
}
