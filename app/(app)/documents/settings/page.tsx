import Link from "next/link";
import { Settings2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getUi } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { InboxSettings } from "@/components/inbox/settings";
import { inboxEncryptionReady } from "@/lib/inbox-crypto";
import { inboxScannerReady } from "@/lib/inbox-scanner";
import { documentContext, documentDate } from "../_context";
const productionWebhookHost = "dashboard-roan-eta-72.vercel.app";
function inboxWebhookUrl(businessId: number, env = process.env) {
  if (env.VERCEL_ENV !== "preview")
    return `https://${productionWebhookHost}/api/line/inbox/${businessId}`;

  // Never display the live endpoint in a Preview if branch metadata is absent.
  const branchHost = env.VERCEL_BRANCH_URL?.toLowerCase();
  if (
    !branchHost ||
    !/^[a-z0-9][a-z0-9-]*-git-[a-z0-9-]+\.vercel\.app$/.test(branchHost) ||
    branchHost === env.VERCEL_PROJECT_PRODUCTION_URL?.toLowerCase()
  )
    return "";
  return `https://${branchHost}/api/line/inbox/${businessId}`;
}

export const maxDuration = 60;
export default async function DocumentSettingsPage() {
  const { ui, uiLocale } = await getUi(),
    context = await documentContext(["OWNER"]);
  if (!context.enabled)
    return <p className="p-5 text-sm text-muted">{ui("inbox.disabled")}</p>;
  const businessId = context.business.id;
  const [connection, grants, audit] = await Promise.all([
    prisma.lineInboxConnection.findUnique({
      where: { businessId },
      select: {
        revision: true,
        enabled: true,
        botName: true,
        tokenCheckedAt: true,
        verifiedWebhookAt: true,
        lastReceivedAt: true,
        lastStoredAt: true,
        lastErrorCode: true,
      },
    }),
    prisma.lineInboxGrant.findMany({
      where: { businessId },
      orderBy: [{ type: "asc" }, { lastSeenAt: "desc" }],
      take: 100,
      select: {
        id: true,
        type: true,
        sourceId: true,
        label: true,
        approved: true,
        notifications: true,
        revision: true,
        webUser: { select: { name: true, email: true } },
      },
    }),
    prisma.lineInboxAudit.findMany({
      where: { businessId },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { id: true, action: true, code: true, createdAt: true },
    }),
  ]);
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader
        icon={Settings2}
        title={ui("inbox.settings")}
        action={
          <Link
            className="inline-flex min-h-11 items-center text-sm underline"
            href="/documents"
          >
            {ui("inbox.back")}
          </Link>
        }
      />
      <InboxSettings
        key={businessId}
        businessId={businessId}
        encryptionReady={inboxEncryptionReady()}
        scannerReady={inboxScannerReady()}
        webhookUrl={inboxWebhookUrl(businessId)}
        connection={
          connection
            ? {
                ...connection,
                tokenCheckedAt: documentDate(
                  connection.tokenCheckedAt,
                  uiLocale
                ),
                verifiedWebhookAt: documentDate(
                  connection.verifiedWebhookAt,
                  uiLocale
                ),
                lastReceivedAt: documentDate(
                  connection.lastReceivedAt,
                  uiLocale
                ),
                lastStoredAt: documentDate(connection.lastStoredAt, uiLocale),
              }
            : null
        }
        grants={grants.map((g) => ({
          id: g.id,
          type: g.type,
          label: g.label,
          tail: g.sourceId.slice(-6),
          approved: g.approved,
          notifications: g.notifications,
          revision: g.revision,
          userName: g.webUser?.name || g.webUser?.email || null,
        }))}
      />
      <details className="rounded-card border border-hairline px-4">
        <summary className="min-h-11 cursor-pointer py-3 text-sm">
          {ui("inbox.activity")}
        </summary>
        <ul className="divide-y divide-hairline text-xs">
          {audit.map((event) => (
            <li
              key={event.id}
              className="flex flex-wrap justify-between gap-2 py-3"
            >
              <span>{ui(`inbox.audit.${event.action}`)}</span>
              <time className="text-muted">
                {documentDate(event.createdAt, uiLocale)}
              </time>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
