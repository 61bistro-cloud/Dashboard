import Link from "next/link";
import { FolderArchive, Settings2 } from "lucide-react";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getUi } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { InboxUpload } from "@/components/inbox/upload";
import { InboxRows } from "@/components/inbox/rows";
import { INBOX_PAGE_SIZE, type InboxRow } from "@/lib/inbox-domain";
import { documentContext, documentDate } from "./_context";
export const maxDuration = 300;
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    page?: string;
    business?: string;
    document?: string;
  }>;
}) {
  const { ui, uiLocale } = await getUi(),
    context = await documentContext(),
    sp = await searchParams;
  if (!context.enabled)
    return (
      <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
        <PageHeader icon={FolderArchive} title={ui("inbox.title")} />
        <p className="rounded-card border border-hairline p-5 text-sm text-muted">
          {ui("inbox.disabled")}
        </p>
      </div>
    );
  const { business, actor } = context,
    canManage = actor.role === "OWNER" || actor.role === "ACCOUNTANT";
  if (sp.business && Number(sp.business) !== business.id)
    return (
      <div className="mx-auto max-w-4xl p-5 text-sm">
        {ui("inbox.chooseBusiness")}
      </div>
    );
  const filter = ["active", "review", "failed"].includes(sp.status || "")
      ? sp.status!
      : "all",
    page = Math.max(1, Math.min(10000, Math.floor(Number(sp.page) || 1)));
  const selected = z.uuid().safeParse(sp.document);
  const where = {
    businessId: business.id,
    kind: { not: "CONTROL" },
    ...(!canManage ? { createdById: actor.id } : {}),
    ...(selected.success ? { id: selected.data } : {}),
    ...(filter === "active"
      ? {
          status: {
            in: [
              "UPLOADING",
              "QUEUED",
              "DOWNLOADING",
              "PROCESSING",
              "QUARANTINED",
            ],
          },
        }
      : filter === "review"
        ? { status: { in: ["PENDING_REVIEW", "DUPLICATE"] } }
        : filter === "failed"
          ? { status: { in: ["FAILED", "UNSUPPORTED", "DENIED"] } }
          : {}),
  };
  const [rows, total, connection] = await Promise.all([
    prisma.documentInbox.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * INBOX_PAGE_SIZE,
      take: INBOX_PAGE_SIZE,
      select: {
        id: true,
        fileName: true,
        origin: true,
        kind: true,
        status: true,
        errorCode: true,
        scanState: true,
        createdAt: true,
        revision: true,
        contentBytes: true,
        notificationError: true,
        quarantineFileId: true,
        reservedFileId: true,
      },
    }),
    prisma.documentInbox.count({ where }),
    prisma.lineInboxConnection.findUnique({
      where: { businessId: business.id },
      select: { enabled: true },
    }),
  ]);
  const views: InboxRow[] = rows.map((row) => ({
    id: row.id,
    fileName: row.fileName,
    origin: row.origin,
    kind: row.kind,
    status: row.status,
    errorCode: row.errorCode,
    scanState: row.scanState,
    createdAt: documentDate(row.createdAt, uiLocale)!,
    revision: row.revision,
    contentBytes: row.contentBytes,
    notificationError: row.notificationError,
    canDownload:
      canManage &&
      row.scanState === "CLEAN" &&
      row.status === "PENDING_REVIEW" &&
      !!row.quarantineFileId,
    canRetry:
      canManage &&
      ["FAILED", "QUARANTINED"].includes(row.status) &&
      row.scanState !== "INFECTED" &&
      ![
        "inbox.errExpiredFile",
        "inbox.errUnsupported",
        "inbox.errFileSize",
        "inbox.errFile",
        "inbox.errFileChanged",
        "inbox.errMissingFile",
      ].includes(row.errorCode || "") &&
      (row.origin === "LINE" || !!row.quarantineFileId || !!row.reservedFileId),
  }));
  const href = (values: { status?: string; page?: number }) =>
    `/documents?${new URLSearchParams({ status: values.status || filter, page: String(values.page || 1), ...(selected.success ? { document: selected.data } : {}) })}`;
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:space-y-6 sm:p-6 lg:p-8">
      <PageHeader
        icon={FolderArchive}
        title={ui("inbox.title")}
        description={ui("inbox.description")}
        action={
          <div className="flex flex-wrap gap-2">
            {connection?.enabled && (
              <Link
                className="inline-flex min-h-11 items-center rounded-pill border border-hairline px-4 text-xs"
                href="/documents/link"
              >
                {ui("inbox.linkAccount")}
              </Link>
            )}
            {actor.role === "OWNER" && (
              <Link
                className="inline-flex min-h-11 items-center gap-2 rounded-pill border border-hairline px-4 text-xs"
                href="/documents/settings"
              >
                <Settings2 className="h-4 w-4" />
                {ui("inbox.settings")}
              </Link>
            )}
          </div>
        }
      />
      <InboxUpload key={business.id} businessId={business.id} />
      <details className="rounded-card border border-hairline px-4 text-xs text-muted">
        <summary className="min-h-11 cursor-pointer py-3">
          {ui("inbox.howTo")}
        </summary>
        <p className="pb-4 leading-relaxed">{ui("inbox.phaseHelp")}</p>
      </details>
      <nav
        aria-label={ui("inbox.filter")}
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {["all", "active", "review", "failed"].map((value) => (
          <Link
            key={value}
            href={href({ status: value })}
            aria-current={filter === value ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-pill border px-4 text-xs ${filter === value ? "border-ink bg-ink text-canvas" : "border-hairline"}`}
          >
            {ui(`inbox.filter.${value}`)}
          </Link>
        ))}
      </nav>
      <InboxRows
        key={`${business.id}:${filter}`}
        businessId={business.id}
        rows={views}
        canManage={canManage}
      />
      {total > INBOX_PAGE_SIZE && (
        <nav
          aria-label={ui("inbox.pagination")}
          className="flex items-center justify-between text-sm"
        >
          {page > 1 ? (
            <Link
              className="inline-flex min-h-11 items-center px-3 underline"
              href={href({ page: page - 1 })}
            >
              {ui("inbox.previous")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs text-muted">
            {page} / {Math.ceil(total / INBOX_PAGE_SIZE)}
          </span>
          {page * INBOX_PAGE_SIZE < total ? (
            <Link
              className="inline-flex min-h-11 items-center px-3 underline"
              href={href({ page: page + 1 })}
            >
              {ui("inbox.next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
