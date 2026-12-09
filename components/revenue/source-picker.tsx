"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useUi } from "@/lib/i18n/use-ui";
import { setRevenueSource } from "@/app/(app)/sales/actions";
import { inputClass, primaryClass } from "./action-dialog";
export function RevenueSourcePicker({
  businessId,
  monthId,
  monthLabel,
  source,
  revision,
  canChange,
}: {
  businessId: number;
  monthId: number;
  monthLabel: string;
  source: "POS" | "MANUAL";
  revision: string;
  canChange: boolean;
}) {
  const { ui } = useUi();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState(source);
  return (
    <details className="rounded-card border border-hairline bg-surface/40">
      <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-medium">
        {ui("revenue.source")}:{" "}
        {ui(source === "POS" ? "revenue.pos" : "revenue.manual")}
        {source === "POS" && canChange && (
          <span className="mt-1 block text-xs font-normal text-muted">
            {ui("revenue.noPosHint")}
          </span>
        )}
      </summary>
      <div className="space-y-3 border-t border-hairline p-4 text-sm">
        <p className="text-muted">{ui("revenue.sourceHelp")}</p>
        {canChange ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pending) return;
              setError("");
              start(async () => {
                try {
                  const result = await setRevenueSource({
                    businessId,
                    fiscalMonthId: monthId,
                    source: chosen,
                    revision,
                  });
                  if (!result.ok) {
                    setError(ui(result.message));
                    return;
                  }
                  router.refresh();
                } catch {
                  setError(ui("revenue.errSave"));
                }
              });
            }}
            className="space-y-3"
          >
            <label className="block">
              {ui("revenue.chooseSource")}
              <select
                className={inputClass}
                value={chosen}
                disabled={pending}
                onChange={(e) => setChosen(e.target.value as typeof source)}
              >
                <option value="POS">{ui("revenue.pos")}</option>
                <option value="MANUAL">{ui("revenue.manual")}</option>
              </select>
            </label>
            <p className="text-xs text-muted">
              {ui("revenue.effective {v0}", { v0: monthLabel })}
            </p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <button
              className={primaryClass}
              type="submit"
              disabled={pending || chosen === source}
            >
              {ui(pending ? "กำลังบันทึก…" : "revenue.useSource")}
            </button>
          </form>
        ) : (
          <p className="text-xs text-muted">{ui("revenue.ownerSource")}</p>
        )}
      </div>
    </details>
  );
}
