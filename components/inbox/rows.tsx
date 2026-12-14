"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileText, RefreshCw, Download } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import {
  classifyInboxDocument,
  retryInboxDocument,
  runInboxQueue,
} from "@/app/(app)/documents/actions";
import { INBOX_KINDS, type InboxRow } from "@/lib/inbox-domain";
export function InboxRows({
  businessId,
  rows,
  canManage,
}: {
  businessId: number;
  rows: InboxRow[];
  canManage: boolean;
}) {
  const { ui } = useUi(),
    router = useRouter();
  const [pending, start] = useTransition(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const active = rows.some(
    (r) =>
      ["UPLOADING", "QUEUED", "DOWNLOADING", "PROCESSING"].includes(r.status) ||
      (r.status === "QUARANTINED" && r.scanState === "PENDING")
  );
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [active, router]);
  function action(operation: () => Promise<{ ok: boolean; message?: string }>) {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const r = await operation();
        if (!r.ok) setError(r.message || "inbox.errUnavailable");
        else router.refresh();
      } catch {
        setError("inbox.errUnavailable");
      }
    });
  }
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{ui("inbox.documents")}</h2>
        {canManage && (
          <button
            type="button"
            disabled={pending}
            className="inline-flex min-h-11 items-center gap-2 rounded-pill border border-hairline px-3 text-xs disabled:opacity-40"
            onClick={() =>
              action(async () => {
                const r = await runInboxQueue({ businessId });
                if (r.ok)
                  setNotice(
                    ui("inbox.processed {v0}", { v0: r.value.processed })
                  );
                return r;
              })
            }
          >
            <RefreshCw
              className={pending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
            />
            {ui("inbox.processQueue")}
          </button>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-input bg-surface p-3 text-sm text-danger"
        >
          {ui(error)}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-muted">
          {notice}
        </p>
      )}
      {!rows.length && (
        <div className="rounded-card border border-dashed border-hairline p-8 text-center text-sm text-muted">
          {ui("inbox.empty")}
        </div>
      )}
      <div className="grid gap-3">
        {rows.map((row) => (
          <article
            key={`${row.id}:${row.revision}`}
            className="rounded-card border border-hairline bg-canvas p-4"
          >
            <div className="flex items-start gap-3">
              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-muted" />
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-sm font-medium">
                  {row.fileName}
                </h3>
                <p className="mt-1 text-xs text-muted">
                  {ui(`inbox.origin.${row.origin}`)} · {row.createdAt}
                  {row.contentBytes !== null
                    ? ` · ${(row.contentBytes / 1024).toFixed(0)} KB`
                    : ""}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`rounded-pill px-2.5 py-1 ${["FAILED", "DENIED", "UNSUPPORTED"].includes(row.status) ? "bg-danger/10 text-danger" : "bg-surface text-ink"}`}
              >
                {ui(`inbox.status.${row.status}`)}
              </span>
              <span className="text-muted">{ui(`inbox.kind.${row.kind}`)}</span>
            </div>
            {row.errorCode && (
              <p className="mt-2 text-xs text-muted">{ui(row.errorCode)}</p>
            )}
            {row.notificationError && (
              <p className="mt-2 text-xs text-muted">
                {ui(row.notificationError)}
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {canManage &&
                row.status === "PENDING_REVIEW" &&
                row.scanState === "CLEAN" && (
                  <label className="min-w-0 flex-1 text-xs sm:flex-none">
                    <span className="sr-only">{ui("inbox.classify")}</span>
                    <select
                      disabled={pending}
                      defaultValue={row.kind}
                      aria-label={ui("inbox.classify")}
                      className="min-h-11 w-full rounded-input border border-hairline bg-canvas px-3 text-xs sm:w-64"
                      onChange={(event) =>
                        action(() =>
                          classifyInboxDocument({
                            businessId,
                            id: row.id,
                            revision: row.revision,
                            kind: event.target.value,
                          })
                        )
                      }
                    >
                      {INBOX_KINDS.filter((k) => k !== "CONTROL").map((k) => (
                        <option key={k} value={k}>
                          {ui(`inbox.kind.${k}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              {row.canDownload && (
                <Link
                  href={`/api/documents/${row.id}/download?business=${businessId}`}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center gap-2 rounded-pill border border-hairline px-3 text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  {ui("inbox.download")}
                </Link>
              )}
              {row.canRetry && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    action(() =>
                      retryInboxDocument({
                        businessId,
                        id: row.id,
                        revision: row.revision,
                      })
                    )
                  }
                  className="inline-flex min-h-11 items-center gap-2 rounded-pill border border-hairline px-3 text-xs disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {ui("inbox.retry")}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
