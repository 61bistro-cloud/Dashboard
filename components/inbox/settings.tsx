"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Circle, Copy } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import {
  pauseInboxConnection,
  refreshInboxGroup,
  saveInboxConnection,
  setInboxGrant,
  testInboxConnection,
} from "@/app/(app)/documents/actions";
import type { InboxConnectionView, InboxGrantView } from "@/lib/inbox-domain";
const input =
  "mt-1 min-h-11 w-full rounded-input border border-hairline bg-canvas px-3 text-sm";
export function InboxSettings({
  businessId,
  connection,
  grants,
  webhookUrl,
  encryptionReady,
  scannerReady,
}: {
  businessId: number;
  connection: InboxConnectionView | null;
  grants: InboxGrantView[];
  webhookUrl: string;
  encryptionReady: boolean;
  scannerReady: boolean;
}) {
  const { ui } = useUi(),
    router = useRouter();
  const [pending, start] = useTransition(),
    [secret, setSecret] = useState(""),
    [token, setToken] = useState(""),
    [enabled, setEnabled] = useState(connection?.enabled || false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [pushes, setPushes] = useState<Record<string, boolean>>({});
  function run(
    operation: () => Promise<{ ok: boolean; message?: string }>,
    success = "inbox.saved"
  ) {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const r = await operation();
        if (!r.ok) setError(r.message || "inbox.errUnavailable");
        else {
          setNotice(ui(success));
          router.refresh();
        }
      } catch {
        setError("inbox.errUnavailable");
      }
    });
  }
  return (
    <div className="space-y-5">
      <section className="rounded-card border border-hairline bg-canvas p-4 sm:p-5">
        <h2 className="text-sm font-semibold">{ui("inbox.connection")}</h2>
        <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
          {[
            ["inbox.tokenChecked", connection?.tokenCheckedAt],
            ["inbox.webhookVerified", connection?.verifiedWebhookAt],
            ["inbox.lastReceived", connection?.lastReceivedAt],
            ["inbox.lastStored", connection?.lastStoredAt],
          ].map(([label, value]) => (
            <div key={label} className="rounded-input bg-surface p-3">
              <p className="text-muted">{ui(label!)}</p>
              <p className="mt-1 flex items-center gap-1.5">
                {value ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Circle className="h-3.5 w-3.5 text-muted" />
                )}
                {value || ui("inbox.notVerified")}
              </p>
            </div>
          ))}
        </div>
        {connection?.botName && (
          <p className="mt-3 text-sm font-medium">
            {connection.botName} ·{" "}
            {ui(connection.enabled ? "inbox.lineEnabled" : "inbox.linePaused")}
          </p>
        )}
        {connection?.lastErrorCode && (
          <p className="mt-2 text-xs text-danger">
            {ui(connection.lastErrorCode)}
          </p>
        )}
        <p className="mt-3 text-xs text-muted">{ui("inbox.connectionHelp")}</p>
        {!scannerReady && (
          <p className="mt-3 rounded-input bg-surface p-3 text-xs text-muted">
            {ui("inbox.scannerWaiting")}
          </p>
        )}
        {!encryptionReady && (
          <p className="mt-3 rounded-input bg-surface p-3 text-xs text-muted">
            {ui("inbox.encryptionWaiting")}
          </p>
        )}
        <details className="mt-4 rounded-input border border-hairline">
          <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm">
            {ui("inbox.configure")}
          </summary>
          <form
            className="space-y-3 border-t border-hairline p-3"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const r = await saveInboxConnection({
                  businessId,
                  revision: connection?.revision || 0,
                  secret,
                  token,
                  enabled,
                });
                if (r.ok) {
                  setSecret("");
                  setToken("");
                }
                return r;
              });
            }}
          >
            <label className="block text-xs">
              {ui("Channel secret")}
              <input
                className={input}
                type="password"
                autoComplete="off"
                value={secret}
                disabled={pending || !encryptionReady}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={ui("เว้นว่างเพื่อใช้ค่าเดิม")}
              />
            </label>
            <label className="block text-xs">
              {ui("Channel access token (long-lived)")}
              <input
                className={input}
                type="password"
                autoComplete="off"
                value={token}
                disabled={pending || !encryptionReady}
                onChange={(e) => setToken(e.target.value)}
                placeholder={ui("เว้นว่างเพื่อใช้ค่าเดิม")}
              />
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={enabled}
                disabled={pending}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              {ui("inbox.enableLine")}
            </label>
            <p className="text-xs text-muted">{ui("inbox.activationHelp")}</p>
            <button
              type="submit"
              disabled={pending || !encryptionReady}
              className="min-h-11 rounded-pill bg-ink px-5 text-sm text-canvas disabled:opacity-40"
            >
              {ui("บันทึก")}
            </button>
          </form>
        </details>
        <div className="mt-3 flex flex-wrap gap-2">
          {connection?.botName && (
            <button
              type="button"
              disabled={pending}
              className="min-h-11 rounded-pill border border-hairline px-4 text-xs disabled:opacity-40"
              onClick={() =>
                run(
                  () => testInboxConnection({ businessId }),
                  "inbox.testPassed"
                )
              }
            >
              {ui("inbox.testConnection")}
            </button>
          )}
          {connection?.enabled && (
            <button
              type="button"
              disabled={pending}
              className="min-h-11 rounded-pill border border-hairline px-4 text-xs disabled:opacity-40"
              onClick={() =>
                run(async () => {
                  const r = await pauseInboxConnection({
                    businessId,
                    revision: connection.revision,
                  });
                  if (r.ok) setEnabled(false);
                  return r;
                })
              }
            >
              {ui("inbox.pauseLine")}
            </button>
          )}
        </div>
        <details className="mt-3">
          <summary className="min-h-11 cursor-pointer py-3 text-xs text-muted">
            {ui("inbox.webhookLink")}
          </summary>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={webhookUrl}
              aria-label={ui("inbox.webhookLink")}
              className={input}
            />
            <button
              type="button"
              aria-label={ui("คัดลอก")}
              className="min-h-11 shrink-0 rounded-pill border border-hairline px-3"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(webhookUrl)
                  .then(() => setNotice(ui("คัดลอกแล้ว")))
                  .catch(() => setError("inbox.errClipboard"));
              }}
            >
              <Copy className="h-4 w-4" />
            </button>
          </div>
        </details>
      </section>
      <section className="rounded-card border border-hairline bg-canvas p-4 sm:p-5">
        <h2 className="text-sm font-semibold">
          {ui("inbox.authorizedSources")}
        </h2>
        <p className="mt-1 text-xs text-muted">{ui("inbox.sourceHelp")}</p>
        {!grants.length && (
          <p className="mt-4 text-sm text-muted">{ui("inbox.noSources")}</p>
        )}
        <div className="mt-3 divide-y divide-hairline">
          {grants.map((grant) => (
            <article key={grant.id} className="space-y-2 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-medium">
                    {grant.userName ||
                      grant.label ||
                      `${ui(`inbox.sourceType.${grant.type}`)} …${grant.tail}`}
                  </h3>
                  <p className="text-xs text-muted">
                    {ui(`inbox.sourceType.${grant.type}`)} · …{grant.tail}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted">
                  {ui(grant.approved ? "inbox.allowed" : "inbox.notAllowed")}
                </span>
              </div>
              <label className="flex min-h-11 items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={pushes[grant.id] ?? grant.notifications}
                  disabled={pending}
                  onChange={(e) =>
                    setPushes((p) => ({ ...p, [grant.id]: e.target.checked }))
                  }
                />
                {ui("inbox.pushUpdates")}
              </label>
              <div className="flex flex-wrap gap-2">
                {grant.type === "GROUP" && (
                  <button
                    type="button"
                    disabled={pending}
                    className="min-h-11 rounded-pill border border-hairline px-3 text-xs"
                    onClick={() =>
                      run(() =>
                        refreshInboxGroup({
                          businessId,
                          id: grant.id,
                          revision: grant.revision,
                        })
                      )
                    }
                  >
                    {ui("inbox.identifyGroup")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={pending}
                  className="min-h-11 rounded-pill border border-hairline px-3 text-xs"
                  onClick={() =>
                    run(() =>
                      setInboxGrant({
                        businessId,
                        id: grant.id,
                        revision: grant.revision,
                        approved: true,
                        notifications: pushes[grant.id] ?? grant.notifications,
                      })
                    )
                  }
                >
                  {ui(
                    grant.approved
                      ? "inbox.savePermissions"
                      : "inbox.allowSource"
                  )}
                </button>
                {grant.approved && (
                  <button
                    type="button"
                    disabled={pending}
                    className="min-h-11 rounded-pill border border-hairline px-3 text-xs text-danger"
                    onClick={() =>
                      run(() =>
                        setInboxGrant({
                          businessId,
                          id: grant.id,
                          revision: grant.revision,
                          approved: false,
                          notifications: false,
                        })
                      )
                    }
                  >
                    {ui("inbox.revokeSource")}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      {error && (
        <p
          role="alert"
          className="rounded-input bg-surface p-3 text-sm text-danger"
        >
          {ui(error)}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}
    </div>
  );
}
