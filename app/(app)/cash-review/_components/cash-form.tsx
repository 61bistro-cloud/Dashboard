"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import { InlineHelp } from "@/components/inline-help";
import {
  cashReviewSchema,
  calculateUsableCash,
  cashAccountRole,
  formatFinancialMoney,
  financialDateLabel,
  type CashReviewInput,
  type CashAccount,
} from "@/lib/financial-health";
import { saveCashReview } from "../../financial-plan/actions";

type Props = {
  businessId: number;
  monthId: number;
  months: { id: number; label: string }[];
  asOfDate: string;
  expectedVersion: number;
  fingerprint: string;
  accounts: CashAccount[];
  unknownAccounts: boolean;
  suggestions: {
    accountId: number;
    latestDate: string | null;
    suggestedBalance: string | null;
  }[];
  initial: CashReviewInput | null;
};
const field =
  "min-h-11 w-full min-w-0 rounded-input border border-hairline bg-canvas px-3 py-2 text-sm";
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-input border border-hairline px-3 py-2 text-sm disabled:opacity-40";

export function CashReviewForm(p: Props) {
  const { ui, uiLocale } = useUi(),
    router = useRouter();
  const eligible = p.accounts.filter(
    (a) => a.active && ["asset", "debt"].includes(cashAccountRole(a))
  );
  const [balances, setBalances] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      eligible.map((a) => [
        a.id,
        String(
          p.initial?.accounts.find((r) => r.accountId === a.id)?.balance ?? ""
        ),
      ])
    )
  );
  const [physical, setPhysical] = useState(
      String(p.initial?.physicalCash ?? "")
    ),
    [tax, setTax] = useState(String(p.initial?.taxReserve ?? "")),
    [buffer, setBuffer] = useState(String(p.initial?.workingBuffer ?? ""));
  const [obligations, setObligations] = useState(p.initial?.obligations ?? []);
  const [assetsChecked, setAssetsChecked] = useState(false),
    [liabilitiesChecked, setLiabilitiesChecked] = useState(false),
    [coverageChecked, setCoverageChecked] = useState(false);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID()),
    [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState<{
      ok: boolean;
      message: string;
    } | null>(null),
    [pending, startTransition] = useTransition();
  const accountKey = eligible
    .map((a) => `${a.id}:${cashAccountRole(a)}`)
    .join(",");
  useEffect(() => {
    setAssetsChecked(false);
    setLiabilitiesChecked(false);
    setCoverageChecked(false);
    setBalances((old) =>
      Object.fromEntries(
        eligible.map((a) => [
          a.id,
          old[a.id] ??
            String(
              p.initial?.accounts.find((r) => r.accountId === a.id)?.balance ??
                ""
            ),
        ])
      )
    );
  }, [p.fingerprint, p.expectedVersion, p.asOfDate, accountKey]);
  function edited() {
    setDirty(true);
    setFeedback(null);
    setAssetsChecked(false);
    setLiabilitiesChecked(false);
    setCoverageChecked(false);
  }
  const input: CashReviewInput = {
    schemaVersion: 1,
    accounts: eligible.map((a) => ({
      accountId: a.id,
      balance: balances[a.id] ?? "",
      checked: true,
    })),
    physicalCash: physical,
    obligations,
    taxReserve: tax,
    workingBuffer: buffer,
    assetsComplete: true,
    liabilitiesComplete: true,
    statementCoverageChecked: true,
  };
  const parsed = cashReviewSchema.safeParse(input);
  let preview: ReturnType<typeof calculateUsableCash> | null = null;
  if (parsed.success && !p.unknownAccounts) {
    try {
      preview = calculateUsableCash(parsed.data, p.accounts);
    } catch {
      /* Invalid balances stay unavailable. */
    }
  }
  function submit() {
    if (
      !parsed.success ||
      !preview ||
      !assetsChecked ||
      !liabilitiesChecked ||
      !coverageChecked
    )
      return;
    startTransition(async () => {
      try {
        const result = await saveCashReview({
          businessId: p.businessId,
          fiscalMonthId: p.monthId,
          requestKey,
          expectedVersion: p.expectedVersion,
          asOfDate: p.asOfDate,
          inputFingerprint: p.fingerprint,
          config: input,
        });
        if (!result.ok) {
          setFeedback({ ok: false, message: result.message });
          setAssetsChecked(false);
          setLiabilitiesChecked(false);
          setCoverageChecked(false);
          if (
            [
              "finance.errStale",
              "finance.errRequest",
              "revenue.errStale",
            ].includes(result.message)
          ) {
            setRequestKey(crypto.randomUUID());
            router.refresh();
          }
          return;
        }
        setFeedback({ ok: true, message: "finance.savedCash" });
        setDirty(false);
        setRequestKey(crypto.randomUUID());
        setAssetsChecked(false);
        setLiabilitiesChecked(false);
        setCoverageChecked(false);
        router.refresh();
      } catch {
        setFeedback({ ok: false, message: "revenue.errSave" });
      }
    });
  }
  const amountField = (
    label: string,
    value: string | number,
    onChange: (value: string) => void
  ) => (
    <label className="block min-w-0 space-y-1 text-xs text-muted">
      <span>{ui(label)}</span>
      <input
        className={field}
        inputMode="decimal"
        value={value}
        placeholder="0.00"
        onChange={(e) => {
          onChange(e.target.value);
          edited();
        }}
      />
    </label>
  );
  return (
    <fieldset disabled={pending} className="min-w-0 space-y-5">
      <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-3">
        <label className="block space-y-1 text-xs text-muted">
          <span>{ui("finance.reviewMonth")}</span>
          <select
            aria-label={ui("finance.reviewMonth")}
            className={field}
            value={p.monthId}
            onChange={(e) => {
              if (!dirty || window.confirm(ui("finance.leaveDraft")))
                router.push(`/cash-review?month=${e.target.value}`);
            }}
          >
            {p.months.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-sm font-medium">
          {ui("finance.cashAsOf {v0}", {
            v0: financialDateLabel(p.asOfDate, uiLocale),
          })}
        </p>
        <p className="text-xs text-muted">{ui("finance.cashBasis")}</p>
      </section>
      {p.unknownAccounts && (
        <p
          role="alert"
          className="rounded-card border border-hairline p-4 text-sm text-danger"
        >
          {ui("finance.errUnknownAccount")}
        </p>
      )}
      <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-4">
        <h2 className="font-semibold">{ui("finance.verifiedBalances")}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {eligible.map((account) => {
            const hint = p.suggestions.find((r) => r.accountId === account.id);
            return (
              <div
                key={account.id}
                className="min-w-0 rounded-input bg-surface p-3 space-y-2"
              >
                <p className="break-words text-sm font-medium">
                  {account.name}
                </p>
                {amountField(
                  cashAccountRole(account) === "debt"
                    ? "finance.cardDebt"
                    : "finance.bankBalance",
                  balances[account.id] ?? "",
                  (value) => setBalances((b) => ({ ...b, [account.id]: value }))
                )}
                <p className="text-xs text-muted">
                  {hint?.latestDate
                    ? ui("finance.sourceDate {v0}", {
                        v0: financialDateLabel(hint.latestDate, uiLocale),
                      })
                    : ui("finance.noStatementBalance")}
                </p>
                {hint?.suggestedBalance !== null &&
                  hint?.suggestedBalance !== undefined && (
                    <button
                      type="button"
                      className={button}
                      onClick={() => {
                        setBalances((b) => ({
                          ...b,
                          [account.id]: hint.suggestedBalance!,
                        }));
                        edited();
                      }}
                    >
                      {ui("finance.useStatementBalance")}
                    </button>
                  )}
              </div>
            );
          })}
        </div>
        {amountField("finance.physicalCash", physical, setPhysical)}
        {!eligible.length && (
          <p className="text-xs text-muted">{ui("finance.cashOnlyHelp")}</p>
        )}
      </section>
      <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{ui("finance.obligations")}</h2>
          <button
            type="button"
            className={button}
            disabled={obligations.length >= 200}
            onClick={() => {
              setObligations((rows) => [
                ...rows,
                {
                  id: crypto.randomUUID(),
                  name: "",
                  kind: "OTHER",
                  amount: "",
                },
              ]);
              edited();
            }}
          >
            <Plus className="h-4 w-4" />
            {ui("finance.addItem")}
          </button>
        </div>
        <p className="text-xs text-muted">{ui("finance.obligationsHelp")}</p>
        {obligations.map((row, i) => (
          <div key={row.id} className="space-y-3 rounded-input bg-surface p-3">
            <label className="block space-y-1 text-xs text-muted">
              <span>{ui("finance.itemName")}</span>
              <input
                className={field}
                maxLength={120}
                value={row.name}
                onChange={(e) => {
                  setObligations((rows) =>
                    rows.map((r, j) =>
                      i === j ? { ...r, name: e.target.value } : r
                    )
                  );
                  edited();
                }}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs text-muted">
                <span>{ui("finance.group")}</span>
                <select
                  aria-label={ui("finance.group")}
                  className={field}
                  value={row.kind}
                  onChange={(e) => {
                    setObligations((rows) =>
                      rows.map((r, j) =>
                        i === j
                          ? { ...r, kind: e.target.value as typeof row.kind }
                          : r
                      )
                    );
                    edited();
                  }}
                >
                  {["SUPPLIER", "WAGES", "RENT", "LOAN", "OTHER"].map(
                    (kind) => (
                      <option key={kind} value={kind}>
                        {ui(`finance.obligation.${kind}`)}
                      </option>
                    )
                  )}
                </select>
              </label>
              {amountField("finance.amount", row.amount, (amount) =>
                setObligations((rows) =>
                  rows.map((r, j) => (i === j ? { ...r, amount } : r))
                )
              )}
            </div>
            <button
              type="button"
              className={`${button} text-muted`}
              onClick={() => {
                setObligations((rows) => rows.filter((_, j) => j !== i));
                edited();
              }}
            >
              <Trash2 className="h-4 w-4" />
              {ui("finance.removeItem")}
            </button>
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          {amountField("finance.taxReserve", tax, setTax)}
          {amountField("finance.workingBuffer", buffer, setBuffer)}
        </div>
      </section>
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5">
        <h2 className="font-semibold">{ui("finance.cashPreview")}</h2>
        {preview ? (
          <>
            <p className="mt-3 break-all text-3xl font-semibold tabular-nums">
              {formatFinancialMoney(preview.withdrawable, uiLocale)}
            </p>
            <dl className="mt-4 space-y-2 text-sm">
              {[
                ["finance.assetsTotal", preview.assets],
                ["finance.liabilitiesTotal", preview.liabilities],
                ["finance.taxReserve", preview.taxReserve],
                ["finance.workingBuffer", preview.workingBuffer],
              ].map(([label, value]) => (
                <div
                  key={String(label)}
                  className="flex flex-wrap justify-between gap-2"
                >
                  <dt className="text-muted">{ui(String(label))}</dt>
                  <dd className="tabular-nums">
                    {formatFinancialMoney(value as bigint, uiLocale)}
                  </dd>
                </div>
              ))}
            </dl>
            {preview.shortfall > 0n && (
              <p className="mt-3 text-sm text-danger">
                {ui("finance.shortfall {v0}", {
                  v0: formatFinancialMoney(preview.shortfall, uiLocale),
                })}
              </p>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">
            {ui("finance.completeInputs")}
          </p>
        )}
      </section>
      <section className="space-y-3 rounded-card border border-hairline p-4 sm:p-5">
        {[
          ["finance.confirmAssets", assetsChecked, setAssetsChecked],
          [
            "finance.confirmLiabilities",
            liabilitiesChecked,
            setLiabilitiesChecked,
          ],
          ["finance.confirmCoverage", coverageChecked, setCoverageChecked],
        ].map(([label, checked, setter]) => (
          <label
            key={String(label)}
            className="flex min-h-11 items-start gap-3 text-sm"
          >
            <input
              className="mt-1"
              type="checkbox"
              checked={checked as boolean}
              onChange={(e) =>
                (setter as (value: boolean) => void)(e.target.checked)
              }
            />
            <span>{ui(String(label))}</span>
          </label>
        ))}
        {feedback && (
          <p
            role="status"
            className={`text-sm ${feedback.ok ? "text-success" : "text-danger"}`}
          >
            {ui(feedback.message)}
          </p>
        )}
        <button
          type="button"
          className={`${button} w-full bg-ink text-canvas sm:w-auto`}
          disabled={
            pending ||
            !preview ||
            !assetsChecked ||
            !liabilitiesChecked ||
            !coverageChecked
          }
          onClick={submit}
        >
          {ui(pending ? "กำลังบันทึก..." : "finance.saveCash")}
        </button>
      </section>
      <InlineHelp title={ui("finance.cashHelpTitle")}>
        <p>{ui("finance.cashHelp")}</p>
      </InlineHelp>
    </fieldset>
  );
}
