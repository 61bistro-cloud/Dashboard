"use client";
import { useState, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import type {
  FoodstorySettings,
  FoodstoryPreview,
  FoodstoryConnectionSummary,
  FoodstoryPreviewRow,
} from "@/lib/foodstory-contract";
import {
  readFoodstorySettings,
  readFoodstoryPreview,
  readFoodstoryCandidate,
  prepareFoodstory,
  probeFoodstory,
  retryFoodstory,
  activateFoodstory,
  pauseFoodstory,
  saveFoodstoryChecks,
  confirmFoodstorySales,
} from "./actions";
type Decision = FoodstoryPreview["decisions"][number];
const button =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-hairline px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45";
const input =
  "min-h-11 w-full min-w-0 rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm";
const section =
  "space-y-4 rounded-2xl border border-hairline bg-canvas p-4 sm:p-5";
function previousDate(date: string) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
export function FoodstorySettingsPanel({
  businessId,
  owner,
  today,
  initial,
  initialError,
}: {
  businessId: number;
  owner: boolean;
  today: string;
  initial: FoodstorySettings | null;
  initialError: string | null;
}) {
  const { ui, uiLocale } = useUi(),
    [settings, setSettings] = useState(initial),
    [feedback, setFeedback] = useState(initialError),
    [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<FoodstoryPreview | null>(null),
    [decisions, setDecisions] = useState<Decision[]>([]),
    [confirmed, setConfirmed] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState<
    Record<string, string>
  >({});
  const money = (value: string | null) =>
    value === null
      ? ui("foodstory.needsCheck")
      : new Intl.NumberFormat(uiLocale === "th" ? "th-TH" : "en-GB", {
          style: "currency",
          currency: "THB",
        }).format(Number(value) / 100);
  const dateTime = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(uiLocale === "th" ? "th-TH" : "en-GB", {
          timeZone: "Asia/Bangkok",
          dateStyle: "short",
          timeStyle: "short",
        }).format(new Date(value))
      : ui("foodstory.notYet");
  async function refresh() {
    const result = await readFoodstorySettings({ businessId });
    if (result.ok) {
      setSettings(result.value);
      return result.value;
    }
    setFeedback(result.message);
    return null;
  }
  async function showPreview(runId: string, page = 1) {
    const result = await readFoodstoryPreview({ businessId, runId, page });
    if (result.ok) {
      setPreview(result.value);
      setDecisions(result.value.decisions);
      setConfirmed(false);
    } else setFeedback(result.message);
  }
  function perform(
    operation: () => Promise<{
      ok: boolean;
      message?: string;
      value?: unknown;
    }>,
    after?: () => Promise<void>
  ) {
    startTransition(async () => {
      setFeedback(null);
      try {
        const result = await operation();
        if (!result.ok) {
          setFeedback(result.message ?? "revenue.errSave");
          return;
        }
        setFeedback("foodstory.saved");
        await refresh();
        if (after) await after();
      } catch {
        setFeedback("revenue.errSave");
      }
    });
  }
  function editDecision(row: FoodstoryPreviewRow, patch: Partial<Decision>) {
    setConfirmed(false);
    setDecisions((current) => {
      const prior = current.find((d) => d.externalKey === row.externalKey);
      return [
        ...current.filter((d) => d.externalKey !== row.externalKey),
        {
          externalKey: row.externalKey,
          sourcePayloadHash: row.sourcePayloadHash,
          resolution: prior?.resolution ?? "NEW",
          ...prior,
          ...patch,
        },
      ];
    });
  }
  function renderReview(row: FoodstoryPreviewRow) {
    const decision = decisions.find((d) => d.externalKey === row.externalKey);
    return (
      <article
        key={row.externalKey}
        className="min-w-0 space-y-3 rounded-xl border border-hairline p-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-all font-medium">
              {row.receiptNumber || row.invoiceId}
            </p>
            <p className="text-xs text-muted">{row.businessDate}</p>
          </div>
          <p className="font-semibold tabular-nums">{money(row.netSatang)}</p>
        </div>
        <p className="text-sm text-muted">
          {ui("foodstory.operation." + row.operation)}
          {row.reason ? " · " + ui("foodstory.reason." + row.reason) : ""}
        </p>
        {row.operation === "REVIEW" && row.recordedNetSatang != null && (
          <p className="text-sm">
            {ui("foodstory.recordedAmount {v0}", {
              v0: money(row.recordedNetSatang),
            })}
          </p>
        )}
        {owner &&
          preview?.run.status !== "COMMITTED" &&
          row.operation === "REVIEW" && (
            <div className="space-y-3">
              {(row.reason === "LEGACY_OVERLAP" ||
                row.reason === "LEGACY_CHANGED" ||
                row.reason === "LEGACY_AMOUNT") && (
                <label className="block space-y-1 text-sm">
                  <span>{ui("foodstory.resolveOverlap")}</span>
                  <select
                    aria-label={
                      ui("foodstory.resolveOverlap") +
                      " " +
                      (row.receiptNumber || row.invoiceId)
                    }
                    className={input}
                    value={
                      decision?.resolution === "CLAIM"
                        ? (decision.posBillId ?? "")
                        : decision?.overlapFingerprint
                          ? "__new"
                          : ""
                    }
                    disabled={pending}
                    onChange={(e) => {
                      const selected = e.target.value;
                      if (!selected) {
                        setDecisions((ds) =>
                          ds.filter((d) => d.externalKey !== row.externalKey)
                        );
                        return;
                      }
                      const match = row.candidates.find(
                        (c) => c.id === selected
                      );
                      editDecision(
                        row,
                        selected === "__new"
                          ? {
                              resolution: "NEW",
                              overlapFingerprint: row.overlapFingerprint,
                              posBillId: undefined,
                              expectedProjectionHash: undefined,
                            }
                          : {
                              resolution: "CLAIM",
                              posBillId: selected,
                              expectedProjectionHash: match?.hash,
                              overlapFingerprint: undefined,
                            }
                      );
                    }}
                  >
                    <option value="">{ui("foodstory.chooseResolution")}</option>
                    {row.candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {ui("foodstory.claimBill")} {c.id} ·{" "}
                        {money(c.netSatang)}
                      </option>
                    ))}
                    <option value="__new">
                      {ui("foodstory.separateBill")}
                    </option>
                  </select>
                  {row.candidatesTotal > row.candidates.length && (
                    <span className="block text-xs text-muted">
                      {ui("foodstory.moreCandidates")}
                    </span>
                  )}
                </label>
              )}
              {row.candidatesTotal > row.candidates.length && (
                <div className="flex min-w-0 flex-wrap gap-2">
                  <input
                    className={input + " flex-1 basis-40"}
                    aria-label={
                      ui("foodstory.searchBill") +
                      " " +
                      (row.receiptNumber || row.invoiceId)
                    }
                    value={candidateSearch[row.externalKey] ?? ""}
                    onChange={(e) =>
                      setCandidateSearch((values) => ({
                        ...values,
                        [row.externalKey]: e.target.value,
                      }))
                    }
                    placeholder={ui("foodstory.searchBill")}
                    disabled={pending}
                  />
                  <button
                    className={button}
                    disabled={
                      pending || !candidateSearch[row.externalKey]?.trim()
                    }
                    onClick={() =>
                      startTransition(async () => {
                        const result = await readFoodstoryCandidate({
                          businessId,
                          runId: preview!.run.id,
                          externalKey: row.externalKey,
                          posBillId: candidateSearch[row.externalKey],
                        });
                        if (!result.ok) {
                          setFeedback(result.message);
                          return;
                        }
                        setPreview((current) =>
                          current
                            ? {
                                ...current,
                                rows: current.rows.map((r) =>
                                  r.externalKey === row.externalKey
                                    ? {
                                        ...r,
                                        candidates: [
                                          ...r.candidates.filter(
                                            (c) => c.id !== result.value.id
                                          ),
                                          result.value,
                                        ],
                                      }
                                    : r
                                ),
                              }
                            : current
                        );
                      })
                    }
                  >
                    {ui("foodstory.search")}
                  </button>
                </div>
              )}
              {(row.reason === "MANUAL_CHANGE" ||
                row.reason === "SOURCE_VERSION") && (
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={decision?.resolution === "ACCEPT_SOURCE"}
                    disabled={pending}
                    onChange={(e) => {
                      if (e.target.checked)
                        editDecision(row, {
                          resolution: "ACCEPT_SOURCE",
                          posBillId: row.posBillId ?? undefined,
                          expectedProjectionHash:
                            row.expectedProjectionHash ?? undefined,
                        });
                      else
                        setDecisions((ds) =>
                          ds.filter((d) => d.externalKey !== row.externalKey)
                        );
                    }}
                  />
                  {ui("foodstory.acceptSource")}
                </label>
              )}
              {row.reason === "REFUND" && (
                <label className="block space-y-1 text-sm">
                  <span>{ui("foodstory.refundNet")}</span>
                  <input
                    aria-label={
                      ui("foodstory.refundNet") +
                      " " +
                      (row.receiptNumber || row.invoiceId)
                    }
                    className={input}
                    inputMode="decimal"
                    placeholder="-100.00"
                    disabled={pending}
                    defaultValue={
                      decision?.refundNetSatang
                        ? String(Number(decision.refundNetSatang) / 100)
                        : ""
                    }
                    onChange={(e) => {
                      const value = e.target.value.trim();
                      if (/^-?\d+(?:\.\d{0,2})?$/.test(value)) {
                        const [whole, decimal = ""] = value
                          .replace("-", "")
                          .split(".");
                        editDecision(row, {
                          refundNetSatang: (
                            (value.startsWith("-") ? -1n : 1n) *
                            (BigInt(whole) * 100n +
                              BigInt(decimal.padEnd(2, "0")))
                          ).toString(),
                        });
                      } else editDecision(row, { refundNetSatang: undefined });
                    }}
                  />
                  <span className="block text-xs text-muted">
                    {ui("foodstory.refundHint")}
                  </span>
                </label>
              )}
            </div>
          )}
      </article>
    );
  }
  if (!settings)
    return (
      <div className={section}>
        <p role="alert" className="text-sm">
          {ui(feedback ?? "revenue.errUnavailable")}
        </p>
        <p className="text-sm text-muted">{ui("foodstory.unavailableHint")}</p>
      </div>
    );
  const unconnected = settings.profiles.filter((p) => !p.connected),
    previewConnection = preview
      ? settings.connections.find((c) => c.id === preview.connection.id)
      : null,
    dirty = Boolean(
      preview && JSON.stringify(decisions) !== JSON.stringify(preview.decisions)
    );
  return (
    <div className="space-y-5" aria-busy={pending}>
      {feedback && (
        <p
          role={feedback === "foodstory.saved" ? "status" : "alert"}
          className="rounded-xl border border-hairline p-3 text-sm"
        >
          {ui(feedback)}
        </p>
      )}
      {!settings.enabled && (
        <p className="rounded-xl bg-amber-500/10 p-3 text-sm">
          {ui(
            settings.configurationError
              ? "foodstory.errConfiguration"
              : "foodstory.offNotice"
          )}
        </p>
      )}
      <details className={section + " group"}>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 font-medium">
          <span>{ui("foodstory.howTitle")}</span>
          <ChevronDown
            aria-hidden="true"
            className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
          />
        </summary>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted">
          <li>{ui("foodstory.howSetup")}</li>
          <li>{ui("foodstory.howProbe")}</li>
          <li>{ui("foodstory.howActivate")}</li>
        </ol>
        <p className="text-sm text-muted">{ui("foodstory.dayHint")}</p>
        <p className="text-sm text-muted">{ui("foodstory.backfillHint")}</p>
      </details>
      {owner && unconnected.length > 0 && (
        <form
          className={section}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            perform(() =>
              prepareFoodstory({
                businessId,
                profileId: String(data.get("profileId")),
                effectiveFrom: String(data.get("effectiveFrom")),
                formatVersion: Number(data.get("formatVersion")) as 1 | 2,
                requestKey: crypto.randomUUID(),
              })
            );
          }}
        >
          <h2 className="font-semibold">{ui("foodstory.prepareTitle")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span>{ui("foodstory.branch")}</span>
              <select name="profileId" className={input} disabled={pending}>
                {unconnected.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.branchRef}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span>{ui("foodstory.startDate")}</span>
              <input
                name="effectiveFrom"
                type="date"
                defaultValue={today}
                required
                className={input}
                disabled={pending}
              />
            </label>
          </div>
          <details>
            <summary className="min-h-11 cursor-pointer py-3 text-sm text-muted">
              {ui("foodstory.moreOptions")}
            </summary>
            <label className="block space-y-1 text-sm">
              <span>{ui("foodstory.formatVersion")}</span>
              <select
                name="formatVersion"
                defaultValue="1"
                className={input}
                disabled={pending}
              >
                <option value="1">1</option>
                <option value="2">2</option>
              </select>
            </label>
          </details>
          <p className="text-xs text-muted">{ui("foodstory.startHint")}</p>
          <button className={button} disabled={pending}>
            {ui("foodstory.prepare")}
          </button>
        </form>
      )}
      {settings.connections.length === 0 && unconnected.length === 0 && (
        <section className={section}>
          <h2 className="font-semibold">{ui("foodstory.noConnection")}</h2>
          <p className="text-sm text-muted">
            {ui("foodstory.noConnectionHint")}
          </p>
        </section>
      )}
      {settings.connections.map((connection) => (
        <section key={connection.id} className={section}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words font-semibold">
                {connection.branchName || connection.branchRef}
              </h2>
              <p className="text-xs text-muted">
                {connection.branchRef} ·{" "}
                {ui("foodstory.status." + connection.status)}
              </p>
            </div>
            {owner && connection.status !== "PAUSED" && (
              <button
                className={button}
                disabled={pending}
                onClick={() =>
                  perform(() =>
                    pauseFoodstory({
                      businessId,
                      connectionId: connection.id,
                      expectedVersion: connection.version,
                    })
                  )
                }
              >
                {ui("foodstory.pause")}
              </button>
            )}
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted">{ui("foodstory.recordedThrough")}</dt>
              <dd className="mt-1 font-medium">
                {connection.lastReportDate ?? ui("foodstory.notYet")}
              </dd>
            </div>
            <div>
              <dt className="text-muted">{ui("foodstory.lastReceived")}</dt>
              <dd className="mt-1">{dateTime(connection.lastReceivedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">{ui("foodstory.startDate")}</dt>
              <dd className="mt-1">{connection.effectiveFrom}</dd>
            </div>
          </dl>
          {connection.lastErrorCode && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              {ui(connection.lastErrorCode)}
            </p>
          )}
          {connection.profileAvailable && !connection.activationApproved && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              {ui("foodstory.errApproval")}
            </p>
          )}
          {owner && (
            <ConnectionFetchForm
              connection={connection}
              today={today}
              pending={pending}
              enabled={settings.enabled}
              onFetch={(reportDate, postingDate) => {
                startTransition(async () => {
                  setFeedback(null);
                  try {
                    const action =
                      connection.status === "ACTIVE" &&
                      settings.enabled &&
                      connection.activationApproved
                        ? retryFoodstory
                        : probeFoodstory;
                    const result = await action({
                      businessId,
                      connectionId: connection.id,
                      expectedVersion: connection.version,
                      reportDate,
                      postingDate,
                      requestKey: crypto.randomUUID(),
                    });
                    await refresh();
                    if (result.ok) {
                      setFeedback(
                        result.value.status === "MISSING"
                          ? "foodstory.errMissing"
                          : result.value.status === "FAILED"
                            ? "foodstory.errTransportUnavailable"
                            : "foodstory.saved"
                      );
                      if (
                        ["PREVIEW", "REVIEW", "COMMITTED"].includes(
                          result.value.status
                        )
                      )
                        await showPreview(result.value.id);
                    } else setFeedback(result.message);
                  } catch {
                    setFeedback("revenue.errSave");
                  }
                });
              }}
            />
          )}
        </section>
      ))}
      {preview && (
        <section className={section} aria-label={ui("foodstory.previewTitle")}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">
                {ui("foodstory.previewTitle")} · {preview.run.reportDate}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {ui("foodstory.runStatus." + preview.run.status)} ·{" "}
                {preview.totalRows === 1
                  ? ui("foodstory.oneBill")
                  : ui("foodstory.billCount {v0}", { v0: preview.totalRows })}
              </p>
            </div>
            <button
              className={button}
              disabled={pending}
              onClick={() => setPreview(null)}
            >
              {ui("foodstory.close")}
            </button>
          </div>
          {preview.run.errorCode && (
            <p
              role="alert"
              className="text-sm text-amber-600 dark:text-amber-400"
            >
              {ui(preview.run.errorCode)}
            </p>
          )}
          <div className="grid min-w-0 gap-3 md:grid-cols-2">
            {preview.rows.map(renderReview)}
          </div>
          {preview.totalRows === 0 && (
            <p className="text-sm text-muted">
              {ui("foodstory.emptyComplete")}
            </p>
          )}
          {dirty && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              {ui("foodstory.saveFirst")}
            </p>
          )}
          {preview.totalRows > preview.pageSize && (
            <nav
              className="flex flex-wrap items-center justify-between gap-2"
              aria-label={ui("foodstory.previewPages")}
            >
              <button
                className={button}
                disabled={pending || dirty || preview.page <= 1}
                onClick={() =>
                  startTransition(() =>
                    showPreview(preview.run.id, preview.page - 1)
                  )
                }
              >
                {ui("foodstory.previous")}
              </button>
              <span className="text-sm">
                {preview.page} /{" "}
                {Math.ceil(preview.totalRows / preview.pageSize)}
              </span>
              <button
                className={button}
                disabled={
                  pending ||
                  dirty ||
                  preview.page * preview.pageSize >= preview.totalRows
                }
                onClick={() =>
                  startTransition(() =>
                    showPreview(preview.run.id, preview.page + 1)
                  )
                }
              >
                {ui("foodstory.next")}
              </button>
            </nav>
          )}
          {owner && preview.run.status !== "COMMITTED" && previewConnection && (
            <div className="space-y-3 border-t border-hairline pt-4">
              <p className="text-sm text-muted">{ui("foodstory.reviewHint")}</p>
              <button
                className={button}
                disabled={pending}
                onClick={() =>
                  perform(
                    () =>
                      saveFoodstoryChecks({
                        businessId,
                        connectionId: previewConnection.id,
                        expectedVersion: previewConnection.version,
                        runId: preview.run.id,
                        expectedRunVersion: preview.run.version,
                        expectedPayloadHash: preview.run.payloadHash!,
                        decisions,
                        confirm: true,
                      }),
                    () => showPreview(preview.run.id, preview.page)
                  )
                }
              >
                {ui("foodstory.saveChecks")}
              </button>
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={confirmed}
                  disabled={pending}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                <span>
                  {ui(
                    previewConnection.status === "ACTIVE"
                      ? "foodstory.confirmSalesLabel"
                      : "foodstory.confirmOwnership"
                  )}
                </span>
              </label>
              {previewConnection.status !== "ACTIVE" ? (
                <button
                  className={button + " bg-ink text-canvas"}
                  disabled={
                    pending ||
                    dirty ||
                    !confirmed ||
                    !settings.enabled ||
                    !previewConnection.activationApproved ||
                    !previewConnection.profileAvailable
                  }
                  onClick={() =>
                    perform(
                      () =>
                        activateFoodstory({
                          businessId,
                          connectionId: previewConnection.id,
                          expectedVersion: previewConnection.version,
                          verifiedRunId: preview.run.id,
                          expectedRunVersion: preview.run.version,
                          expectedPayloadHash: preview.run.payloadHash!,
                          expectedDecisionsHash: preview.decisionsHash,
                          ownershipConfirmed: true,
                        }),
                      () => showPreview(preview.run.id, preview.page)
                    )
                  }
                >
                  {ui("foodstory.activate")}
                </button>
              ) : (
                <button
                  className={button + " bg-ink text-canvas"}
                  disabled={
                    pending ||
                    !confirmed ||
                    !settings.enabled ||
                    !previewConnection.activationApproved
                  }
                  onClick={() =>
                    perform(
                      () =>
                        confirmFoodstorySales({
                          businessId,
                          connectionId: previewConnection.id,
                          expectedVersion: previewConnection.version,
                          runId: preview.run.id,
                          expectedRunVersion: preview.run.version,
                          expectedPayloadHash: preview.run.payloadHash!,
                          decisions,
                          confirm: true,
                        }),
                      () => showPreview(preview.run.id, preview.page)
                    )
                  }
                >
                  {ui("foodstory.confirmSales")}
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {settings.runs.length > 0 && (
        <section className={section}>
          <h2 className="font-semibold">{ui("foodstory.historyTitle")}</h2>
          <div className="divide-y divide-hairline">
            {settings.runs.map((run) => (
              <div
                key={run.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">
                    {run.reportDate ?? run.postingDate} ·{" "}
                    {ui("foodstory.runStatus." + run.status)}
                  </p>
                  <p className="text-xs text-muted">
                    {dateTime(run.createdAt)}
                    {run.status === "COMMITTED"
                      ? ` · ${ui("foodstory.added")} ${run.rowsInserted} · ${ui("foodstory.updated")} ${run.rowsUpdated}`
                      : ""}
                  </p>
                </div>
                {["PREVIEW", "REVIEW", "COMMITTED"].includes(run.status) && (
                  <button
                    className={button}
                    disabled={pending}
                    onClick={() => startTransition(() => showPreview(run.id))}
                  >
                    {ui("foodstory.details")}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
function ConnectionFetchForm({
  connection,
  today,
  pending,
  enabled,
  onFetch,
}: {
  connection: FoodstoryConnectionSummary;
  today: string;
  pending: boolean;
  enabled: boolean;
  onFetch: (reportDate: string, postingDate: string) => void;
}) {
  const { ui } = useUi();
  return (
    <form
      className="space-y-3 border-t border-hairline pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        onFetch(
          String(values.get("reportDate")),
          String(values.get("postingDate"))
        );
      }}
    >
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span>{ui("foodstory.reportDate")}</span>
          <input
            className={input}
            name="reportDate"
            type="date"
            defaultValue={previousDate(today)}
            max={today}
            required
            disabled={pending}
          />
        </label>
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm text-muted">
            {ui("foodstory.backfillOptions")}
          </summary>
          <label className="block space-y-1 text-sm">
            <span>{ui("foodstory.postingDate")}</span>
            <input
              className={input}
              name="postingDate"
              type="date"
              defaultValue={today}
              max={today}
              required
              disabled={pending}
            />
          </label>
        </details>
      </div>
      <button
        className={button}
        disabled={pending || connection.busy || !connection.profileAvailable}
      >
        {ui(
          connection.busy
            ? "foodstory.busy"
            : connection.status === "ACTIVE" &&
                enabled &&
                connection.activationApproved
              ? "foodstory.retry"
              : "foodstory.probe"
        )}
      </button>
    </form>
  );
}
