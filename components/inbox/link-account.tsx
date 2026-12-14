"use client";
import { useEffect, useState, useTransition } from "react";
import { useUi } from "@/lib/i18n/use-ui";
import { createInboxLink } from "@/app/(app)/documents/actions";
export function InboxLinkAccount({
  businessId,
  linked,
}: {
  businessId: number;
  linked: boolean;
}) {
  const { ui, uiLocale } = useUi();
  const [pending, start] = useTransition(),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false),
    [code, setCode] = useState<{
      code: string;
      expiresAt: string;
      botBasicId: string | null;
    } | null>(null);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(
      () => {
        setCode(null);
        setError("inbox.errLinkExpired");
      },
      Math.max(0, new Date(code.expiresAt).getTime() - Date.now())
    );
    return () => clearTimeout(timer);
  }, [code]);
  const command = code
    ? `${uiLocale === "th" ? "เชื่อมบัญชี" : "link"} ${code.code}`
    : "";
  return (
    <section className="space-y-4 rounded-card border border-hairline bg-canvas p-4 sm:p-5">
      <h2 className="text-sm font-semibold">
        {ui(linked ? "inbox.linked" : "inbox.linkAccount")}
      </h2>
      <p className="text-sm text-muted">{ui("inbox.linkHelp")}</p>
      {!linked && (
        <button
          type="button"
          disabled={pending}
          className="min-h-11 rounded-pill bg-ink px-5 text-sm text-canvas disabled:opacity-40"
          onClick={() => {
            setError("");
            setCopied(false);
            start(async () => {
              try {
                const r = await createInboxLink({ businessId });
                if (!r.ok) setError(r.message);
                else setCode(r.value);
              } catch {
                setError("inbox.errUnavailable");
              }
            });
          }}
        >
          {ui("inbox.createLinkCode")}
        </button>
      )}
      {code && (
        <div className="space-y-3 rounded-input bg-surface p-3">
          <p className="text-xs text-muted">{ui("inbox.codeHelp")}</p>
          <p className="break-all rounded-input border border-hairline p-3 font-mono text-sm">
            {command}
          </p>
          <button
            type="button"
            className="min-h-11 rounded-pill border border-hairline px-4 text-xs"
            onClick={() =>
              navigator.clipboard
                ?.writeText(command)
                .then(() => setCopied(true))
                .catch(() => setError("inbox.errClipboard"))
            }
          >
            {ui(copied ? "คัดลอกแล้ว" : "inbox.copyCommand")}
          </button>
          {code.botBasicId && (
            <a
              className="ml-3 inline-flex min-h-11 items-center text-sm underline"
              href={`https://line.me/R/ti/p/${encodeURIComponent(code.botBasicId)}`}
              target="_blank"
              rel="noreferrer"
            >
              {ui("inbox.openBot")}
            </a>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {ui(error)}
        </p>
      )}
    </section>
  );
}
