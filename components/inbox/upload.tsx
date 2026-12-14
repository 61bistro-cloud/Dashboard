"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import { uploadInboxDocument } from "@/app/(app)/documents/actions";
import { MAX_WEB_DOCUMENT_BYTES } from "@/lib/inbox-domain";
type Selected = {
  id: string;
  file: File;
  state: "waiting" | "uploading" | "done" | "error";
  error?: string;
};
export function InboxUpload({ businessId }: { businessId: number }) {
  const { ui } = useUi(),
    router = useRouter();
  const [files, setFiles] = useState<Selected[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const alive = useRef(true),
    running = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const patch = (id: string, changes: Partial<Selected>) => {
    if (alive.current)
      setFiles((previous) =>
        previous.map((f) => (f.id === id ? { ...f, ...changes } : f))
      );
  };
  async function upload() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      for (const entry of files.filter((f) => f.state !== "done")) {
        if (!alive.current) break;
        if (entry.file.size > MAX_WEB_DOCUMENT_BYTES || !entry.file.size) {
          patch(entry.id, { state: "error", error: "inbox.errWebFileSize" });
          continue;
        }
        patch(entry.id, { state: "uploading", error: undefined });
        const data = new FormData();
        data.set("businessId", String(businessId));
        data.set("uploadId", entry.id);
        data.set("file", entry.file);
        try {
          const result = await uploadInboxDocument(data);
          patch(
            entry.id,
            result.ok
              ? { state: "done" }
              : { state: "error", error: result.message }
          );
        } catch {
          patch(entry.id, { state: "error", error: "inbox.errUnavailable" });
        }
      }
      if (alive.current) router.refresh();
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className="rounded-card border border-hairline bg-canvas p-4 sm:p-5"
      aria-labelledby="inbox-upload-title"
    >
      <h2
        id="inbox-upload-title"
        className="flex items-center gap-2 text-sm font-semibold"
      >
        <Upload className="h-4 w-4" />
        {ui("inbox.upload")}
      </h2>
      <p className="mt-1 text-xs text-muted">{ui("inbox.uploadHelp")}</p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          type="file"
          multiple
          disabled={busy}
          accept=".jpg,.jpeg,.png,.pdf,.xls,.xlsx,.csv"
          aria-label={ui("inbox.chooseFiles")}
          className="min-w-0 flex-1 rounded-input border border-hairline px-3 py-2 text-sm file:mr-3 file:rounded-pill file:border-0 file:bg-surface file:px-3 file:py-2 file:text-ink"
          onChange={(event) => {
            const chosen = Array.from(event.target.files || []);
            setError("");
            if (
              chosen.length > 50 ||
              chosen.reduce((sum, f) => sum + f.size, 0) > 100 * 1024 * 1024
            ) {
              setError("inbox.errBatch");
              event.target.value = "";
              return;
            }
            setFiles(
              chosen.map((file) => ({
                id: crypto.randomUUID(),
                file,
                state: "waiting",
              }))
            );
          }}
        />
        <button
          type="button"
          onClick={upload}
          disabled={busy || !files.some((f) => f.state !== "done")}
          className="min-h-11 rounded-pill bg-ink px-5 py-2 text-sm font-medium text-canvas disabled:opacity-40"
        >
          {ui(busy ? "inbox.uploading" : "inbox.uploadAll")}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {ui(error)}
        </p>
      )}
      <ul
        aria-live="polite"
        className="mt-3 max-h-64 divide-y divide-hairline overflow-y-auto text-xs"
      >
        {files.map((file) => (
          <li
            key={file.id}
            className="flex items-start justify-between gap-3 py-2"
          >
            <span className="min-w-0 break-words">{file.file.name}</span>
            <span
              className={
                file.state === "error"
                  ? "text-danger"
                  : file.state === "done"
                    ? "text-success"
                    : "text-muted"
              }
            >
              {ui(file.error || `inbox.uploadState.${file.state}`)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
