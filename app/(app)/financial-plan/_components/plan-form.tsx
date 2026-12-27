"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import { COST_GROUPS } from "@/lib/cost-plan";
import { financialPreset } from "@/lib/financial-presets";
import {
  BUSINESS_TYPES,
  financialPlanSchema,
  calculateFinancialTargets,
  formatFinancialMoney,
  type FinancialPlanInput,
} from "@/lib/financial-health";
import { InlineHelp } from "@/components/inline-help";
import { saveFinancialPlan } from "../actions";
import { previewFinancialPlanFile } from "../import-actions";
import type { PlanImportResult } from "@/lib/financial-plan-import";

type MenuDraft = Omit<FinancialPlanInput["menus"][number], "units"> & {
  units: string;
};
type Draft = Omit<FinancialPlanInput, "menus" | "costsConfirmed"> & {
  menus: MenuDraft[];
  costsConfirmed: boolean;
};
type Props = {
  businessId: number;
  monthId: number;
  month: { calendarYear: number; calendarMonth: number };
  months: { id: number; label: string }[];
  effectiveFrom: string;
  expectedVersion: number;
  initial: FinancialPlanInput;
  nowISO: string;
  historical: boolean;
  owner: boolean;
};
const field =
  "min-h-11 w-full min-w-0 rounded-input border border-hairline bg-canvas px-3 py-2 text-sm";
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-input border border-hairline px-3 py-2 text-sm disabled:opacity-40";

export function FinancialPlanForm(p: Props) {
  const { ui, uiLocale } = useUi(),
    router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => ({
    ...p.initial,
    menus: p.initial.menus.map((m) => ({ ...m, units: String(m.units) })),
    costsConfirmed: false,
  }));
  const [closed, setClosed] = useState(p.initial.closedDates.join("\n")),
    [extra, setExtra] = useState(p.initial.extraOpenDates.join("\n"));
  const [allowHistorical, setAllowHistorical] = useState(false),
    [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [feedback, setFeedback] = useState<{
      ok: boolean;
      message: string;
    } | null>(null),
    [pending, startTransition] = useTransition();
  const [dirty, setDirty] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState<PlanImportResult | null>(null);
  useEffect(() => {
    setDraft((d) => ({ ...d, costsConfirmed: false }));
    setAllowHistorical(false);
  }, [p.expectedVersion, p.effectiveFrom, p.historical, p.owner]);
  const canUsePreset =
    draft.fixed.every((r) => String(r.amount).trim() === "") &&
    draft.rates.every((r) => String(r.percent).trim() === "") &&
    draft.menus.length === 0;
  const dates = (value: string) =>
    value
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean);
  const parsed = financialPlanSchema.safeParse({
    ...draft,
    closedDates: dates(closed),
    extraOpenDates: dates(extra),
    menus: draft.menus.map((m) => ({
      ...m,
      units: /^\d+$/.test(m.units) ? Number(m.units) : NaN,
    })),
    costsConfirmed: true,
  });
  const preview = parsed.success
    ? calculateFinancialTargets(parsed.data, p.month, [], new Date(p.nowISO))
    : null;
  const change = (edit: (current: Draft) => Draft) => {
    setDraft((current) => ({ ...edit(current), costsConfirmed: false }));
    setDirty(true);
    setFeedback(null);
  };
  function switchMonth(id: string) {
    if (!dirty || window.confirm(ui("finance.leaveDraft")))
      router.push(`/financial-plan?month=${id}`);
  }
  function presets() {
    if (!canUsePreset) return;
    const suggestion = financialPreset(draft.businessType);
    change((current) => ({
      ...current,
      fixed: suggestion.fixed.map((r) => ({
        ...r,
        id: crypto.randomUUID(),
        name: ui(r.name),
        amount: "",
      })),
      rates: suggestion.rates
        .filter((r) => current.mode !== "MENU" || r.group === "selling")
        .map((r) => ({
          ...r,
          id: crypto.randomUUID(),
          name: ui(r.name),
          percent: "",
        })),
    }));
  }
  function downloadTemplate() {
    const content =
      "\uFEFFType,Name,Group,Amount,Percent,Net Price,Unit Cost,Units\r\nfixed,Rent,occupancy,,,,,\r\npercent,Ingredients,raw,,,,,\r\n";
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/csv;charset=utf-8" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "kamlai-plan-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  function previewImport() {
    if (!file) return;
    startTransition(async () => {
      try {
        const form = new FormData();
        form.set("file", file);
        setImported(await previewFinancialPlanFile(p.businessId, form));
      } catch {
        setImported({ ok: false, message: "finance.importFormat" });
      }
    });
  }
  function submit() {
    if (
      !parsed.success ||
      !draft.costsConfirmed ||
      (p.historical && (!p.owner || !allowHistorical))
    )
      return;
    const config = {
      ...draft,
      closedDates: dates(closed),
      extraOpenDates: dates(extra),
      menus: draft.menus.map((m) => ({ ...m, units: Number(m.units) })),
      costsConfirmed: true as const,
    };
    startTransition(async () => {
      try {
        const result = await saveFinancialPlan({
          businessId: p.businessId,
          requestKey,
          expectedVersion: p.expectedVersion,
          effectiveFrom: p.effectiveFrom,
          allowHistorical,
          config,
        });
        if (!result.ok) {
          setFeedback({ ok: false, message: result.message });
          setDraft((d) => ({ ...d, costsConfirmed: false }));
          if (
            [
              "finance.errStale",
              "finance.errRequest",
              "finance.errHistorical",
              "revenue.errStale",
            ].includes(result.message)
          ) {
            setRequestKey(crypto.randomUUID());
            router.refresh();
          }
          return;
        }
        setFeedback({ ok: true, message: "finance.savedPlan" });
        setDirty(false);
        setRequestKey(crypto.randomUUID());
        setDraft((d) => ({ ...d, costsConfirmed: false }));
        router.refresh();
      } catch {
        setFeedback({ ok: false, message: "revenue.errSave" });
      }
    });
  }
  const groupSelect = (value: string, onChange: (value: any) => void) => (
    <label className="min-w-0 space-y-1 text-xs text-muted">
      <span>{ui("finance.group")}</span>
      <select
        aria-label={ui("finance.group")}
        className={field}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {COST_GROUPS.map((g) => (
          <option key={g.id} value={g.id}>
            {ui(g.label)}
          </option>
        ))}
      </select>
    </label>
  );
  const moneyField = (
    label: string,
    value: string | number,
    onChange: (v: string) => void,
    integer = false
  ) => (
    <label className="min-w-0 space-y-1 text-xs text-muted">
      <span>{ui(label)}</span>
      <input
        className={field}
        inputMode={integer ? "numeric" : "decimal"}
        value={value}
        placeholder={integer ? "1" : "0.00"}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
  return (
    <fieldset disabled={pending} className="min-w-0 space-y-5">
      <section className="space-y-4 rounded-card border border-hairline p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-xs text-muted">
            <span>{ui("finance.effectiveMonth")}</span>
            <select
              aria-label={ui("finance.effectiveMonth")}
              className={field}
              value={p.monthId}
              onChange={(e) => switchMonth(e.target.value)}
            >
              {p.months.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>{ui("finance.businessType")}</span>
            <select
              aria-label={ui("finance.businessType")}
              className={field}
              value={draft.businessType}
              onChange={(e) =>
                change((d) => ({
                  ...d,
                  businessType: e.target.value as Draft["businessType"],
                }))
              }
            >
              {BUSINESS_TYPES.map((type) => (
                <option key={type} value={type}>
                  {ui(`finance.type.${type}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          className={button}
          disabled={!canUsePreset}
          onClick={presets}
        >
          <Plus className="h-4 w-4" />
          {ui("finance.addPresets")}
        </button>
        <p className="text-xs text-muted">{ui("finance.planDoesNotPost")}</p>
        <details className="rounded-input border border-hairline p-3">
          <summary className="min-h-11 cursor-pointer py-2 text-sm">
            {ui("finance.importTitle")}
          </summary>
          <div className="mt-2 space-y-3">
            <p className="text-xs text-muted">{ui("finance.importHelp")}</p>
            <button type="button" className={button} onClick={downloadTemplate}>
              {ui("finance.importTemplate")}
            </button>
            <label className="block space-y-1 text-xs text-muted">
              <span>{ui("finance.importFile")}</span>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.xlsx"
                className={field}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setImported(null);
                }}
              />
            </label>
            <button
              type="button"
              className={button}
              disabled={!file}
              onClick={previewImport}
            >
              {ui("finance.importPreview")}
            </button>
            {imported &&
              (imported.ok ? (
                <div className="space-y-3">
                  <p className="text-sm">
                    {ui("finance.importCount {v0}", { v0: imported.count })}
                  </p>
                  <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
                    {[
                      ...imported.rows.fixed.map((r) => ({
                        id: r.id,
                        text: `${r.name} · ${ui("finance.fixedCosts")} · ${r.amount}`,
                      })),
                      ...imported.rows.rates.map((r) => ({
                        id: r.id,
                        text: `${r.name} · ${r.percent}%`,
                      })),
                      ...imported.rows.menus.map((r) => ({
                        id: r.id,
                        text: `${r.name} · ${r.netPrice} / ${r.unitCost} × ${r.units}`,
                      })),
                    ].map((r) => (
                      <li className="break-words" key={r.id}>
                        {r.text}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      if (!window.confirm(ui("finance.importReplace"))) return;
                      change((d) => ({
                        ...d,
                        ...imported.rows,
                        menus: imported.rows.menus.map((m) => ({
                          ...m,
                          units: String(m.units),
                        })),
                      }));
                      setImported(null);
                      setFile(null);
                      if (fileInput.current) fileInput.current.value = "";
                    }}
                  >
                    {ui("finance.importApply")}
                  </button>
                </div>
              ) : (
                <p role="alert" className="text-sm text-danger">
                  {ui(imported.message)}
                  {imported.row !== undefined
                    ? ` · ${ui("finance.importRowNumber {v0}", { v0: imported.row })}`
                    : ""}
                </p>
              ))}
          </div>
        </details>
      </section>

      <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{ui("finance.fixedCosts")}</h2>
          <button
            type="button"
            className={button}
            disabled={draft.fixed.length >= 200}
            onClick={() =>
              change((d) => ({
                ...d,
                fixed: [
                  ...d.fixed,
                  {
                    id: crypto.randomUUID(),
                    name: "",
                    group: "admin",
                    amount: "",
                  },
                ],
              }))
            }
          >
            <Plus className="h-4 w-4" />
            {ui("finance.addItem")}
          </button>
        </div>
        {draft.fixed.map((row, i) => (
          <div className="rounded-input bg-surface p-3 space-y-3" key={row.id}>
            <label className="block space-y-1 text-xs text-muted">
              <span>{ui("finance.itemName")}</span>
              <input
                className={field}
                maxLength={120}
                value={row.name}
                onChange={(e) =>
                  change((d) => ({
                    ...d,
                    fixed: d.fixed.map((r, j) =>
                      j === i ? { ...r, name: e.target.value } : r
                    ),
                  }))
                }
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              {groupSelect(row.group, (group) =>
                change((d) => ({
                  ...d,
                  fixed: d.fixed.map((r, j) => (j === i ? { ...r, group } : r)),
                }))
              )}
              {moneyField("finance.monthlyAmount", row.amount, (amount) =>
                change((d) => ({
                  ...d,
                  fixed: d.fixed.map((r, j) =>
                    j === i ? { ...r, amount } : r
                  ),
                }))
              )}
            </div>
            <button
              type="button"
              className={`${button} text-muted`}
              onClick={() =>
                change((d) => ({
                  ...d,
                  fixed: d.fixed.filter((_, j) => j !== i),
                }))
              }
            >
              <Trash2 className="h-4 w-4" />
              {ui("finance.removeItem")}
            </button>
          </div>
        ))}
      </section>

      <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-4">
        <label className="block space-y-1 text-xs text-muted">
          <span>{ui("finance.costMode")}</span>
          <select
            aria-label={ui("finance.costMode")}
            className={field}
            value={draft.mode}
            onChange={(e) => {
              const mode = e.target.value as Draft["mode"];
              if (
                mode === "PERCENT" &&
                draft.menus.length &&
                !window.confirm(ui("finance.clearMenus"))
              )
                return;
              change((d) => ({
                ...d,
                mode,
                menus: mode === "PERCENT" ? [] : d.menus,
              }));
            }}
          >
            <option value="PERCENT">{ui("finance.percentMode")}</option>
            <option value="MENU">{ui("finance.menuMode")}</option>
          </select>
        </label>
        {draft.mode === "MENU" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{ui("finance.menuCosts")}</h2>
              <button
                type="button"
                className={button}
                disabled={draft.menus.length >= 200}
                onClick={() =>
                  change((d) => ({
                    ...d,
                    menus: [
                      ...d.menus,
                      {
                        id: crypto.randomUUID(),
                        name: "",
                        netPrice: "",
                        unitCost: "",
                        units: "",
                      },
                    ],
                  }))
                }
              >
                <Plus className="h-4 w-4" />
                {ui("finance.addMenu")}
              </button>
            </div>
            <p className="text-xs text-muted">{ui("finance.menuHelp")}</p>
            {draft.menus.map((row, i) => (
              <div
                key={row.id}
                className="space-y-3 rounded-input bg-surface p-3"
              >
                <label className="block space-y-1 text-xs text-muted">
                  <span>{ui("finance.menuName")}</span>
                  <input
                    className={field}
                    value={row.name}
                    maxLength={120}
                    onChange={(e) =>
                      change((d) => ({
                        ...d,
                        menus: d.menus.map((r, j) =>
                          j === i ? { ...r, name: e.target.value } : r
                        ),
                      }))
                    }
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {moneyField(
                    "finance.netUnitPrice",
                    row.netPrice,
                    (netPrice) =>
                      change((d) => ({
                        ...d,
                        menus: d.menus.map((r, j) =>
                          j === i ? { ...r, netPrice } : r
                        ),
                      }))
                  )}
                  {moneyField("finance.unitCost", row.unitCost, (unitCost) =>
                    change((d) => ({
                      ...d,
                      menus: d.menus.map((r, j) =>
                        j === i ? { ...r, unitCost } : r
                      ),
                    }))
                  )}
                  {moneyField(
                    "finance.units",
                    row.units,
                    (units) =>
                      change((d) => ({
                        ...d,
                        menus: d.menus.map((r, j) =>
                          j === i ? { ...r, units } : r
                        ),
                      })),
                    true
                  )}
                </div>
                <button
                  type="button"
                  className={`${button} text-muted`}
                  onClick={() =>
                    change((d) => ({
                      ...d,
                      menus: d.menus.filter((_, j) => j !== i),
                    }))
                  }
                >
                  <Trash2 className="h-4 w-4" />
                  {ui("finance.removeItem")}
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            {ui(
              draft.mode === "MENU"
                ? "finance.additionalRates"
                : "finance.variableCosts"
            )}
          </h2>
          <button
            type="button"
            className={button}
            disabled={draft.rates.length >= 100}
            onClick={() =>
              change((d) => ({
                ...d,
                rates: [
                  ...d.rates,
                  {
                    id: crypto.randomUUID(),
                    name: "",
                    group: "selling",
                    percent: "",
                  },
                ],
              }))
            }
          >
            <Plus className="h-4 w-4" />
            {ui("finance.addItem")}
          </button>
        </div>
        {draft.rates.map((row, i) => (
          <div className="rounded-input bg-surface p-3 space-y-3" key={row.id}>
            <label className="block space-y-1 text-xs text-muted">
              <span>{ui("finance.itemName")}</span>
              <input
                className={field}
                maxLength={120}
                value={row.name}
                onChange={(e) =>
                  change((d) => ({
                    ...d,
                    rates: d.rates.map((r, j) =>
                      j === i ? { ...r, name: e.target.value } : r
                    ),
                  }))
                }
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              {groupSelect(row.group, (group) =>
                change((d) => ({
                  ...d,
                  rates: d.rates.map((r, j) => (j === i ? { ...r, group } : r)),
                }))
              )}
              {moneyField("finance.percent", row.percent, (percent) =>
                change((d) => ({
                  ...d,
                  rates: d.rates.map((r, j) =>
                    j === i ? { ...r, percent } : r
                  ),
                }))
              )}
            </div>
            <button
              type="button"
              className={`${button} text-muted`}
              onClick={() =>
                change((d) => ({
                  ...d,
                  rates: d.rates.filter((_, j) => j !== i),
                }))
              }
            >
              <Trash2 className="h-4 w-4" />
              {ui("finance.removeItem")}
            </button>
          </div>
        ))}
      </section>

      <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-4">
        <h2 className="font-semibold">{ui("finance.daysAndGoal")}</h2>
        <fieldset>
          <legend className="text-xs text-muted">
            {ui("finance.openWeekdays")}
          </legend>
          <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
            {["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"].map((label, day) => (
              <label
                key={day}
                className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-input border border-hairline p-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={draft.openWeekdays.includes(day)}
                  onChange={(e) =>
                    change((d) => ({
                      ...d,
                      openWeekdays: e.target.checked
                        ? [...d.openWeekdays, day].sort()
                        : d.openWeekdays.filter((v) => v !== day),
                    }))
                  }
                />
                {ui(label)}
              </label>
            ))}
          </div>
        </fieldset>
        <details className="rounded-input border border-hairline p-3">
          <summary className="min-h-11 cursor-pointer py-1 text-sm">
            {ui("finance.exceptions")}
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-muted">
              <span>{ui("finance.closedDates")}</span>
              <textarea
                className={field}
                rows={3}
                value={closed}
                placeholder="2027-01-01"
                onChange={(e) => {
                  setClosed(e.target.value);
                  change((d) => d);
                }}
              />
            </label>
            <label className="space-y-1 text-xs text-muted">
              <span>{ui("finance.extraOpenDates")}</span>
              <textarea
                className={field}
                rows={3}
                value={extra}
                placeholder="2027-01-02"
                onChange={(e) => {
                  setExtra(e.target.value);
                  change((d) => d);
                }}
              />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted">
            {ui("finance.dateLinesHelp")}
          </p>
        </details>
        {moneyField("finance.profitGoal", draft.profitGoal, (profitGoal) =>
          change((d) => ({ ...d, profitGoal }))
        )}
      </section>

      <section
        className="rounded-card border border-hairline bg-surface p-4 sm:p-5"
        aria-label={ui("finance.preview")}
      >
        <h2 className="font-semibold">{ui("finance.preview")}</h2>
        {preview?.status === "ready" ? (
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            {[
              ["finance.monthlyBep", preview.breakEven],
              ["finance.dailyBep", preview.dailyBreakEven],
              ["finance.monthlyTarget", preview.target],
              ["finance.dailyTarget", preview.dailyTarget],
            ].map(([label, value]) => (
              <div className="min-w-0" key={String(label)}>
                <dt className="text-xs text-muted">{ui(String(label))}</dt>
                <dd className="mt-1 break-all text-2xl font-semibold tabular-nums">
                  {formatFinancialMoney(value as bigint, uiLocale)}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-3 text-sm text-muted">
            {ui(
              preview?.status === "unavailable"
                ? preview.reason
                : "finance.completeInputs"
            )}
          </p>
        )}
        {preview && (
          <p className="mt-3 text-xs text-muted">
            {ui("finance.openDayCount {v0}", { v0: preview.openDays })}
          </p>
        )}
      </section>
      <div className="space-y-3 rounded-card border border-hairline p-4 sm:p-5">
        {p.historical && (
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              disabled={!p.owner}
              checked={allowHistorical}
              onChange={(e) => setAllowHistorical(e.target.checked)}
            />
            <span>
              {ui(
                p.owner
                  ? "finance.confirmHistorical"
                  : "finance.ownerHistoricalOnly"
              )}
            </span>
          </label>
        )}
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={draft.costsConfirmed}
            onChange={(e) =>
              setDraft((d) => ({ ...d, costsConfirmed: e.target.checked }))
            }
          />
          <span>{ui("finance.confirmCosts")}</span>
        </label>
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
            !parsed.success ||
            !draft.costsConfirmed ||
            (p.historical && (!allowHistorical || !p.owner))
          }
          onClick={submit}
        >
          {ui(pending ? "กำลังบันทึก..." : "finance.savePlan")}
        </button>
      </div>
      <InlineHelp title={ui("finance.planHelpTitle")}>
        <p>{ui("finance.planHelp")}</p>
      </InlineHelp>
    </fieldset>
  );
}
