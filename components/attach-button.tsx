"use client";
import { useRef, useState, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, Loader2, X, ExternalLink, FolderOpen } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import {
  attachFile,
  removeAttachment,
  listAttachmentCandidates,
  attachExistingEvidence,
} from "@/app/(app)/attachments/actions";
export type AttachedFile = { id: number; name: string; webViewLink: string };
export function AttachButton({
  businessId,
  refType,
  refId,
  fiscalMonthId,
  kind = "SLIP",
  files,
  disabled = false,
  canUpload = true,
}: {
  businessId?: number;
  refType: "BANK_TX" | "PURCHASE" | "FIXED_COST" | "CLOSING" | "POS";
  refId: string;
  fiscalMonthId?: number | null;
  kind?: "SLIP" | "BILL";
  files: AttachedFile[];
  disabled?: boolean;
  canUpload?: boolean;
}) {
  const { ui } = useUi(),
    router = useRouter(),
    input = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition(),
    [error, setError] = useState<string | null>(null),
    [chooser, setChooser] = useState(false),
    [query, setQuery] = useState(""),
    [allMonths, setAllMonths] = useState(false),
    [candidates, setCandidates] = useState<AttachedFile[]>([]),
    [page, setPage] = useState(1),
    [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    setCandidates([]);
    setChooser(false);
    setError(null);
    setPage(1);
  }, [businessId, refType, refId, fiscalMonthId]);
  function load(nextPage = 1, all = allMonths) {
    if (!businessId) return;
    setError(null);
    start(async () => {
      try {
        const result = await listAttachmentCandidates({
          businessId,
          ...(!all && fiscalMonthId ? { fiscalMonthId } : {}),
          query,
          page: nextPage,
        });
        if (!result.ok) setError(ui(result.message));
        else {
          setCandidates(result.value.files);
          setHasMore(result.value.hasMore);
          setPage(nextPage);
        }
      } catch {
        setError(ui("workflow.attachmentRead"));
      }
    });
  }
  function choose(id: number) {
    if (!businessId) return;
    setError(null);
    start(async () => {
      try {
        const result = await attachExistingEvidence({
          businessId,
          refType,
          refId,
          fiscalMonthId: fiscalMonthId ?? null,
          sourceFileId: id,
        });
        if (!result.ok) setError(ui(result.message));
        else {
          setChooser(false);
          router.refresh();
        }
      } catch {
        setError(ui("workflow.attachmentRead"));
      }
    });
  }
  return (
    <div className="min-w-0 space-y-2">
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((file) => (
            <li key={file.id} className="flex min-w-0 items-center gap-1">
              <a
                href={file.webViewLink}
                target="_blank"
                rel="noreferrer"
                title={file.name}
                className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-input px-2 text-xs underline underline-offset-4"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{file.name}</span>
              </a>
              <button
                type="button"
                disabled={pending || disabled}
                aria-label={ui("workflow.detachEvidence")}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-input text-muted hover:bg-surface disabled:opacity-40"
                onClick={() => {
                  setError(null);
                  start(async () => {
                    try {
                      const result = await removeAttachment(file.id);
                      if (!result.ok) setError(ui(result.message));
                      else router.refresh();
                    } catch {
                      setError(ui("workflow.attachmentRead"));
                    }
                  });
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending || disabled || !canUpload}
          onClick={() => input.current?.click()}
          className="inline-flex min-h-11 items-center gap-2 rounded-input border border-hairline px-3 py-2 text-xs disabled:opacity-40"
        >
          <Paperclip className="h-4 w-4" />
          {ui("workflow.uploadEvidence")}
        </button>
        {businessId && (
          <button
            type="button"
            disabled={pending || disabled}
            onClick={() => {
              setChooser(!chooser);
              if (!chooser) load();
            }}
            aria-expanded={chooser}
            className="inline-flex min-h-11 items-center gap-2 rounded-input border border-hairline px-3 py-2 text-xs disabled:opacity-40"
          >
            <FolderOpen className="h-4 w-4" />
            {ui("workflow.chooseExistingEvidence")}
          </button>
        )}
        {pending && (
          <span
            role="status"
            className="inline-flex min-h-11 items-center gap-2 text-xs text-muted"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            {ui("กำลังบันทึก…")}
          </span>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf"
        disabled={pending || disabled || !canUpload}
        className="hidden"
        aria-label={ui("workflow.uploadEvidence")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          setError(null);
          start(async () => {
            try {
              const form = new FormData();
              form.set("refType", refType);
              form.set("refId", refId);
              form.set("kind", kind);
              if (businessId) form.set("businessId", String(businessId));
              if (fiscalMonthId)
                form.set("fiscalMonthId", String(fiscalMonthId));
              form.set("file", file);
              const result = await attachFile(form);
              if (!result.ok) setError(ui(result.message));
              else router.refresh();
            } catch {
              setError(ui("workflow.attachmentUpload"));
            } finally {
              if (input.current) input.current.value = "";
            }
          });
        }}
      />
      {chooser && (
        <div className="space-y-3 rounded-input border border-hairline bg-canvas p-3">
          <div className="flex flex-wrap gap-2">
            <input
              aria-label={ui("workflow.searchEvidence")}
              value={query}
              maxLength={120}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  load();
                }
              }}
              className="min-h-11 min-w-0 flex-1 rounded-input border border-hairline bg-canvas px-3 text-base"
              placeholder={ui("workflow.searchEvidence")}
            />
            <button
              type="button"
              disabled={pending}
              onClick={() => load()}
              className="min-h-11 rounded-input border border-hairline px-3 text-xs"
            >
              {ui("ค้นหา")}
            </button>
          </div>
          <label className="inline-flex min-h-11 items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={allMonths}
              onChange={(e) => {
                setAllMonths(e.target.checked);
                load(1, e.target.checked);
              }}
            />
            {ui("workflow.searchAllMonths")}
          </label>
          {!pending && !candidates.length && (
            <p className="text-xs text-muted">
              {ui("workflow.noEvidenceFound")}
            </p>
          )}
          <ul className="space-y-1">
            {candidates.map((file) => (
              <li
                key={file.id}
                className="flex min-w-0 items-center gap-2 rounded-input border border-hairline-soft px-2"
              >
                <button
                  type="button"
                  disabled={pending || disabled}
                  onClick={() => choose(file.id)}
                  className="min-h-11 min-w-0 flex-1 break-words py-2 text-left text-xs"
                >
                  {file.name}
                </button>
                <a
                  href={file.webViewLink}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={ui("workflow.openOriginal")}
                  className="flex h-11 w-11 shrink-0 items-center justify-center"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            {page > 1 && (
              <button
                type="button"
                disabled={pending}
                onClick={() => load(page - 1)}
                className="min-h-11 rounded-input border border-hairline px-3 text-xs"
              >
                {ui("หน้าก่อน")}
              </button>
            )}
            {hasMore && (
              <button
                type="button"
                disabled={pending}
                onClick={() => load(page + 1)}
                className="min-h-11 rounded-input border border-hairline px-3 text-xs"
              >
                {ui("หน้าถัดไป")}
              </button>
            )}
          </div>
          <p className="text-xs leading-5 text-muted">
            {ui("workflow.existingEvidenceHint")}
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="break-words text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
