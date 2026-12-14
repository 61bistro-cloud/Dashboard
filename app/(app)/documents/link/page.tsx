import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getUi } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { InboxLinkAccount } from "@/components/inbox/link-account";
import { documentContext } from "../_context";
export default async function DocumentLinkPage() {
  const { ui } = await getUi(),
    context = await documentContext();
  if (!context.enabled)
    return <p className="p-5 text-sm text-muted">{ui("inbox.disabled")}</p>;
  const linked = await prisma.lineInboxGrant.findFirst({
    where: {
      businessId: context.business.id,
      webUserId: context.actor.id,
      type: "USER",
      approved: true,
      revokedAt: null,
    },
    select: { id: true },
  });
  return (
    <div className="mx-auto max-w-2xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader
        icon={MessageCircle}
        title={ui("inbox.linkAccount")}
        action={
          <Link
            className="inline-flex min-h-11 items-center text-sm underline"
            href="/documents"
          >
            {ui("inbox.back")}
          </Link>
        }
      />
      <InboxLinkAccount
        key={context.business.id}
        businessId={context.business.id}
        linked={!!linked}
      />
    </div>
  );
}
