"use client";
import { useState, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useUi } from "@/lib/i18n/use-ui";
import {
  salesReceiptCandidates,
  matchSalesReceipts,
} from "@/app/(app)/sales/actions";
import { RevenueDialog, inputClass, primaryClass } from "./action-dialog";
import { RevenueVoidDialog } from "./receipt-editor";
import { SaleEditor, type SalesMonth } from "./sale-editor";

type Data = Extract<
  Awaited<ReturnType<typeof salesReceiptCandidates>>,
  { ok: true }
>["value"];
type Selection = {
  id: string;
  saleId: string;
  amount: string;
  deduction: string;
  note: string;
  existingReceiptId?: string;
  revision?: number;
};
const money = (n: number) =>
  n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export function BankSalesReceiptButton({
  businessId,
  bankTransactionId,
  matchedAmount,
  deposit,
  months,
  canCreateManual,
}: {
  businessId: number;
  bankTransactionId: number;
  matchedAmount: number;
  deposit: number;
  months: SalesMonth[];
  canCreateManual: boolean;
}) {
  const { ui } = useUi();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 whitespace-nowrap rounded-pill border border-hairline px-3 py-2 text-xs hover:bg-surface"
      >
        {ui(
          matchedAmount >= deposit && deposit > 0
            ? "revenue.matched"
            : matchedAmount > 0
              ? "revenue.partMatched"
              : "revenue.matchSale"
        )}
      </button>
      {open && (
        <BankSalesReceiptDialog
          businessId={businessId}
          bankTransactionId={bankTransactionId}
          months={months}
          canCreateManual={canCreateManual}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
export function BankSalesReceiptDialog({
  businessId,
  bankTransactionId,
  months,
  canCreateManual,
  onClose,
}: {
  businessId: number;
  bankTransactionId: number;
  months: SalesMonth[];
  canCreateManual: boolean;
  onClose: () => void;
}) {
  const { ui } = useUi();
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [mode, setMode] = useState("MATCH");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Record<string, Selection>>({});
  const [newSale, setNewSale] = useState(false);
  const [unmatching, setUnmatching] = useState<{
    id: string;
    revision: number;
  } | null>(null);
  async function load(searchValue = search, pageValue = page) {
    const result = await salesReceiptCandidates({
      businessId,
      bankTransactionId,
      search: searchValue,
      page: pageValue,
    });
    if (!result.ok) {
      setError(ui(result.message));
      return;
    }
    setData(result.value);
  }
  useEffect(() => {
    start(async () => {
      try {
        await load("", 1);
      } catch {
        setError(ui("revenue.errSave"));
      }
    });
  }, [businessId, bankTransactionId]);
  function reload() {
    start(async () => {
      try {
        await load();
      } catch {
        setError(ui("revenue.errSave"));
      }
    });
    router.refresh();
  }
  const allocated =
    Object.values(selected).reduce(
      (sum, r) => sum + Math.round(Number(r.amount.replaceAll(",", "")) * 100),
      0
    ) / 100;
  function toggle(
    key: string,
    saleId: string,
    remaining: number,
    receipt?: {
      id: string;
      revision: number;
      amount: number;
      deduction: number;
    }
  ) {
    setSelected((previous) => {
      const copy = { ...previous };
      if (copy[key]) {
        delete copy[key];
        return copy;
      }
      const used =
        Object.values(previous).reduce(
          (s, r) => s + Math.round(Number(r.amount.replaceAll(",", "")) * 100),
          0
        ) / 100;
      copy[key] = {
        id: crypto.randomUUID(),
        saleId,
        amount: String(
          receipt?.amount ??
            Math.max(0, Math.min(remaining, (data?.bank.available ?? 0) - used))
        ),
        deduction: String(receipt?.deduction ?? 0),
        note: "",
        ...(receipt
          ? { existingReceiptId: receipt.id, revision: receipt.revision }
          : {}),
      };
      return copy;
    });
  }
  function searchPage(next: number) {
    setPage(next);
    setError("");
    start(async () => {
      try {
        await load(search, next);
      } catch {
        setError(ui("revenue.errSave"));
      }
    });
  }
  return (
    <RevenueDialog
      title={ui("revenue.matchSale")}
      onClose={onClose}
      busy={pending}
    >
      <div className="space-y-4">
        {data && (
          <>
            <p className="break-words text-sm text-muted">
              {data.bank.date} · {data.bank.description}
            </p>
            <div className="grid grid-cols-2 gap-3 rounded-card bg-surface p-3">
              <div>
                <p className="text-xs text-muted">{ui("revenue.bankCredit")}</p>
                <p className="mt-1 break-all text-lg font-semibold tabular-nums">
                  {money(data.bank.amount)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">
                  {ui("revenue.unallocated")}
                </p>
                <p className="mt-1 break-all text-lg font-semibold tabular-nums">
                  {money(data.bank.available)}
                </p>
              </div>
            </div>
            {data.closed && (
              <p role="status" className="text-sm text-muted">
                {ui("revenue.errClosed")}
              </p>
            )}
            {data.linked.length > 0 && (
              <details className="rounded-input border border-hairline">
                <summary className="min-h-11 cursor-pointer p-3 text-sm font-medium">
                  {ui("revenue.linkedPayments")} ({data.linked.length})
                </summary>
                <div className="space-y-2 border-t border-hairline p-3">
                  {data.linked.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-input bg-surface p-3 text-sm"
                    >
                      <p>
                        {r.sale.customerName ||
                          r.sale.reference ||
                          ui("revenue.dailySales")}{" "}
                        · {r.sale.saleDate}
                      </p>
                      <p className="mt-1 font-medium tabular-nums">
                        {money(r.amount)}
                      </p>
                      <button
                        type="button"
                        disabled={pending || data.closed}
                        onClick={() =>
                          setUnmatching({ id: r.id, revision: r.revision })
                        }
                        className="min-h-11 text-xs text-danger underline disabled:opacity-50"
                      >
                        {ui("revenue.unmatch")}
                      </button>
                    </div>
                  ))}
                </div>
              </details>
            )}
            <div
              role="tablist"
              aria-label={ui("revenue.inflowAction")}
              className="grid grid-cols-3 gap-2"
            >
              {["MATCH", "NEW", "OTHER"].map((value) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={mode === value}
                  disabled={pending}
                  onClick={() => setMode(value)}
                  className={`min-h-12 rounded-input border px-2 py-2 text-xs ${mode === value ? "border-ink bg-surface font-medium" : "border-hairline text-muted"}`}
                >
                  {ui("revenue.action." + value)}
                </button>
              ))}
            </div>
            {mode === "MATCH" && (
              <div role="tabpanel" className="space-y-4">
                <p className="text-xs text-muted">{ui("revenue.matchHelp")}</p>
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    searchPage(1);
                  }}
                >
                  <label className="min-w-0 flex-1 text-sm">
                    {ui("revenue.search")}
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      disabled={pending}
                      className={inputClass}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={pending}
                    className="min-h-11 rounded-input border border-hairline px-4 text-sm"
                  >
                    {ui("ค้นหา")}
                  </button>
                </form>
                <div className="space-y-3">
                  {data.sales.map((sale) => {
                    const oldReceipts = sale.receipts.filter(
                      (r) =>
                        !r.bankTransactionId &&
                        r.amount > 0 &&
                        r.receivedDate <= data.bank.date
                    );
                    if (sale.remaining <= 0 && !oldReceipts.length) return null;
                    const key = "sale:" + sale.id;
                    return (
                      <section
                        key={sale.id}
                        className="rounded-card border border-hairline p-3"
                      >
                        <h3 className="text-sm font-medium">
                          {sale.customerName ||
                            sale.reference ||
                            ui("revenue.dailySales")}
                        </h3>
                        <p className="mt-1 text-xs text-muted">
                          {sale.saleDate}
                          {sale.reference ? ` · ${sale.reference}` : ""}
                        </p>
                        {sale.remaining > 0 && (
                          <div className="mt-2">
                            <label className="flex min-h-11 items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                disabled={pending || data.closed}
                                checked={!!selected[key]}
                                onChange={() =>
                                  toggle(key, sale.id, sale.remaining)
                                }
                              />
                              <span>
                                {ui("revenue.payOutstanding")} ·{" "}
                                {money(sale.remaining)}
                              </span>
                            </label>
                            {selected[key] && (
                              <div className="space-y-2 pl-5">
                                <label className="block text-xs">
                                  {ui("revenue.receivedAmount")}
                                  <input
                                    inputMode="decimal"
                                    value={selected[key].amount}
                                    disabled={pending}
                                    onChange={(e) =>
                                      setSelected((s) => ({
                                        ...s,
                                        [key]: {
                                          ...s[key],
                                          amount: e.target.value,
                                        },
                                      }))
                                    }
                                    className={inputClass}
                                  />
                                </label>
                                <details>
                                  <summary className="cursor-pointer py-2 text-xs text-muted">
                                    {ui("revenue.withheldFee")}
                                  </summary>
                                  <input
                                    aria-label={ui("revenue.withheldFee")}
                                    value={selected[key].deduction}
                                    inputMode="decimal"
                                    disabled={pending}
                                    onChange={(e) =>
                                      setSelected((s) => ({
                                        ...s,
                                        [key]: {
                                          ...s[key],
                                          deduction: e.target.value,
                                        },
                                      }))
                                    }
                                    className={inputClass}
                                  />
                                  <p className="mt-2 text-xs text-muted">
                                    {ui("revenue.feeHelp")}
                                  </p>
                                </details>
                              </div>
                            )}
                          </div>
                        )}
                        {oldReceipts.map((receipt) => (
                          <label
                            key={receipt.id}
                            className="mt-2 flex min-h-11 items-center gap-2 text-xs"
                          >
                            <input
                              type="checkbox"
                              disabled={pending || data.closed}
                              checked={!!selected["receipt:" + receipt.id]}
                              onChange={() =>
                                toggle(
                                  "receipt:" + receipt.id,
                                  sale.id,
                                  0,
                                  receipt
                                )
                              }
                            />
                            <span>
                              {ui("revenue.linkRecorded")} ·{" "}
                              {receipt.receivedDate} · {money(receipt.amount)}
                            </span>
                          </label>
                        ))}
                      </section>
                    );
                  })}
                </div>
                {data.sales.length === 0 && (
                  <p className="text-sm text-muted">
                    {ui("revenue.noCandidates")}
                  </p>
                )}
                <div className="flex items-center justify-between text-sm">
                  <button
                    type="button"
                    disabled={pending || page <= 1}
                    onClick={() => searchPage(page - 1)}
                    className="min-h-11 px-3 disabled:opacity-40"
                  >
                    {ui("ก่อนหน้า")}
                  </button>
                  <span>{page}</span>
                  <button
                    type="button"
                    disabled={pending || !data.hasMore}
                    onClick={() => searchPage(page + 1)}
                    className="min-h-11 px-3 disabled:opacity-40"
                  >
                    {ui("ถัดไป")}
                  </button>
                </div>
                <p className="text-sm">
                  {ui("revenue.selectedAmount")}{" "}
                  <strong className="tabular-nums">{money(allocated)}</strong>
                </p>
                {allocated > data.bank.available && (
                  <p role="alert" className="text-sm text-danger">
                    {ui("revenue.errBankLimit")}
                  </p>
                )}
                <button
                  type="button"
                  disabled={
                    pending ||
                    data.closed ||
                    Object.keys(selected).length === 0 ||
                    !Number.isFinite(allocated) ||
                    allocated > data.bank.available
                  }
                  className={primaryClass}
                  onClick={() => {
                    setError("");
                    start(async () => {
                      try {
                        const result = await matchSalesReceipts({
                          businessId,
                          bankTransactionId,
                          allocations: Object.values(selected),
                        });
                        if (!result.ok) {
                          setError(ui(result.message));
                          return;
                        }
                        setSelected({});
                        await load();
                        router.refresh();
                      } catch {
                        setError(ui("revenue.errSave"));
                      }
                    });
                  }}
                >
                  {ui(pending ? "กำลังบันทึก…" : "revenue.confirmMatch")}
                </button>
              </div>
            )}
            {mode === "NEW" && (
              <div role="tabpanel" className="space-y-3">
                <p className="text-sm text-muted">
                  {ui("revenue.newBankSaleHelp")}
                </p>
                <p className="text-xs text-muted">
                  {ui("revenue.grossBeforeFees")}
                </p>
                {!canCreateManual && (
                  <p className="text-sm text-muted">
                    {ui("revenue.chooseManualFirst")}
                  </p>
                )}
                <button
                  type="button"
                  disabled={
                    pending ||
                    data.closed ||
                    !canCreateManual ||
                    data.bank.available <= 0
                  }
                  className={primaryClass}
                  onClick={() => setNewSale(true)}
                >
                  {ui("revenue.addSale")}
                </button>
              </div>
            )}
            {mode === "OTHER" && (
              <div role="tabpanel" className="space-y-3">
                <p className="text-sm text-muted">
                  {ui("revenue.otherInflowHelp")}
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className={primaryClass}
                >
                  {ui("revenue.returnCategories")}
                </button>
              </div>
            )}
          </>
        )}
        {pending && (
          <p role="status" className="text-sm text-muted">
            {ui("กำลังบันทึก…")}
          </p>
        )}
        {error && (
          <div>
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
            {!data && (
              <button
                type="button"
                onClick={reload}
                className="min-h-11 text-sm underline"
              >
                {ui("ลองอีกครั้ง")}
              </button>
            )}
          </div>
        )}
      </div>
      {newSale && data && (
        <SaleEditor
          businessId={businessId}
          months={months}
          defaultDate={data.bank.date}
          bank={{
            id: data.bank.id,
            date: data.bank.date,
            available: data.bank.available,
          }}
          onClose={() => setNewSale(false)}
          onSaved={reload}
        />
      )}
      {unmatching && (
        <RevenueVoidDialog
          businessId={businessId}
          {...unmatching}
          kind="match"
          onClose={() => setUnmatching(null)}
          onSaved={reload}
        />
      )}
    </RevenueDialog>
  );
}
