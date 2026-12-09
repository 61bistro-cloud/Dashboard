"use client";
import Link from "next/link";
import { useState } from "react";
import { Plus, ChevronDown } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import type { ManualSaleView } from "@/lib/revenue-data";
import { SaleEditor, type SalesMonth } from "./sale-editor";
import { ReceiptEditor, RevenueVoidDialog } from "./receipt-editor";
import { inputClass, primaryClass } from "./action-dialog";
const money = (n: number) =>
  n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export function ManualSalesPanel({
  businessId,
  monthId,
  sales,
  months,
  defaultDate,
  canManage,
  canAdd = true,
  outstanding = false,
}: {
  businessId: number;
  monthId: number;
  sales: ManualSaleView[];
  months: SalesMonth[];
  defaultDate: string;
  canManage: boolean;
  canAdd?: boolean;
  outstanding?: boolean;
}) {
  const { ui } = useUi();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ManualSaleView | null>(null);
  const [receiving, setReceiving] = useState<ManualSaleView | null>(null);
  const [voiding, setVoiding] = useState<{
    id: string;
    revision: number;
    kind: "sale" | "receipt";
  } | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const totals = sales.reduce(
    (s, r) => ({
      net: s.net + r.net,
      received: s.received + r.received,
      remaining: s.remaining + r.remaining,
    }),
    { net: 0, received: 0, remaining: 0 }
  );
  const filtered = sales.filter((r) =>
    `${r.customerName} ${r.reference} ${r.note} ${r.saleDate}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase())
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          ["revenue.netSales", totals.net],
          ["revenue.received", totals.received],
          ["revenue.remaining", totals.remaining],
        ].map(([label, value]) => (
          <section
            key={String(label)}
            className={`min-w-0 rounded-card border border-hairline p-4 ${label === "revenue.netSales" ? "col-span-2 sm:col-span-1" : ""}`}
          >
            <h2 className="text-xs text-muted">{ui(String(label))}</h2>
            <p className="mt-2 break-all text-xl sm:text-2xl font-semibold tabular-nums">
              {money(Number(value))}
            </p>
          </section>
        ))}
      </div>
      <p className="text-xs text-muted">
        {ui(outstanding ? "revenue.allOutstandingHelp" : "revenue.summaryHelp")}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {canAdd && (
          <button
            type="button"
            className={primaryClass}
            onClick={() => setAdding(true)}
          >
            <Plus className="mr-1 h-4 w-4" />
            {ui("revenue.addSale")}
          </button>
        )}
        <Link
          href={`/pos-sales?month=${monthId}${outstanding ? "" : "&view=receivables"}`}
          className="inline-flex min-h-11 items-center px-2 text-sm underline underline-offset-4"
        >
          {ui(outstanding ? "revenue.showMonth" : "revenue.allOutstanding")}
        </Link>
        <Link
          href={`/bank?month=${monthId}`}
          className="inline-flex min-h-11 items-center px-2 text-sm underline underline-offset-4"
        >
          {ui("revenue.openReconcile")}
        </Link>
      </div>
      <label className="block text-sm">
        {ui("revenue.search")}
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className={inputClass}
        />
      </label>
      {filtered.length === 0 ? (
        <p className="rounded-card border border-dashed border-hairline p-6 text-sm text-muted">
          {ui("revenue.empty")}
        </p>
      ) : (
        <section className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline">
          {filtered.slice((page - 1) * 50, page * 50).map((sale) => (
            <details key={sale.id + ":" + sale.revision} className="group/sale">
              <summary className="flex min-h-20 cursor-pointer list-none items-center justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {sale.customerName ||
                      sale.reference ||
                      ui("revenue.dailySales")}
                  </span>
                  <span className="mt-1 block text-xs text-muted">
                    {sale.saleDate}
                    {sale.reference ? ` · ${sale.reference}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-right">
                    <span className="block text-sm font-semibold tabular-nums">
                      {money(sale.amount)}
                    </span>
                    <span
                      className={
                        "mt-1 block text-xs " +
                        (sale.remaining > 0 ? "text-danger" : "text-muted")
                      }
                    >
                      {ui("revenue.status." + sale.status)}
                    </span>
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted group-open/sale:rotate-180" />
                </span>
              </summary>
              <div className="space-y-3 border-t border-hairline bg-surface/30 p-4 text-sm">
                <dl className="space-y-2">
                  {[
                    ["revenue.netSales", sale.net],
                    ["revenue.vat", sale.vat],
                    ["revenue.received", sale.received],
                    ["revenue.withheldFee", sale.deduction],
                    ["revenue.remaining", sale.remaining],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className="flex flex-wrap justify-between gap-2"
                    >
                      <dt className="text-muted">{ui(String(label))}</dt>
                      <dd className="font-medium tabular-nums">
                        {money(Number(value))}
                      </dd>
                    </div>
                  ))}
                </dl>
                {sale.note && (
                  <p className="whitespace-pre-wrap break-words text-muted">
                    {sale.note}
                  </p>
                )}
                {canManage && (
                  <div className="flex flex-wrap gap-2">
                    {sale.remaining > 0 && (
                      <button
                        type="button"
                        className={primaryClass}
                        onClick={() => setReceiving(sale)}
                      >
                        {ui("revenue.recordReceipt")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="min-h-11 rounded-pill border border-hairline px-4"
                      onClick={() => setEditing(sale)}
                    >
                      {ui("แก้ไข")}
                    </button>
                    <button
                      type="button"
                      className="min-h-11 px-3 text-danger"
                      onClick={() =>
                        setVoiding({
                          id: sale.id,
                          revision: sale.revision,
                          kind: "sale",
                        })
                      }
                    >
                      {ui("revenue.voidSale")}
                    </button>
                  </div>
                )}
                {sale.receipts.length > 0 && (
                  <div className="space-y-2 border-t border-hairline pt-3">
                    <h3 className="font-medium">
                      {ui("revenue.receiptHistory")}
                    </h3>
                    {sale.receipts.map((receipt) => (
                      <div
                        key={receipt.id}
                        className="rounded-input border border-hairline p-3"
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            {receipt.receivedDate} ·{" "}
                            {ui("revenue.channel." + receipt.method)}
                          </span>
                          <span className="font-medium tabular-nums">
                            {money(receipt.amount)}
                          </span>
                        </div>
                        {receipt.deduction > 0 && (
                          <p className="mt-1 text-xs text-muted">
                            {ui("revenue.withheldFee")}{" "}
                            {money(receipt.deduction)}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-muted">
                          {ui(
                            receipt.bankTransactionId
                              ? "revenue.matched"
                              : "revenue.notMatched"
                          )}
                        </p>
                        {receipt.note && (
                          <p className="mt-1 break-words text-xs text-muted">
                            {receipt.note}
                          </p>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            className="mt-1 min-h-11 text-xs text-danger underline"
                            onClick={() =>
                              setVoiding({
                                id: receipt.id,
                                revision: receipt.revision,
                                kind: "receipt",
                              })
                            }
                          >
                            {ui("revenue.voidReceipt")}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </details>
          ))}
        </section>
      )}
      {filtered.length > 50 && (
        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
            className="min-h-11 px-3 disabled:opacity-40"
          >
            {ui("ก่อนหน้า")}
          </button>
          <span>
            {page} / {Math.ceil(filtered.length / 50)}
          </span>
          <button
            type="button"
            disabled={page >= Math.ceil(filtered.length / 50)}
            onClick={() => setPage((p) => p + 1)}
            className="min-h-11 px-3 disabled:opacity-40"
          >
            {ui("ถัดไป")}
          </button>
        </div>
      )}
      {adding && (
        <SaleEditor
          businessId={businessId}
          months={months}
          defaultDate={defaultDate}
          onClose={() => setAdding(false)}
        />
      )}
      {editing && (
        <SaleEditor
          businessId={businessId}
          months={months}
          defaultDate={defaultDate}
          sale={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {receiving && (
        <ReceiptEditor
          businessId={businessId}
          sale={receiving}
          onClose={() => setReceiving(null)}
        />
      )}
      {voiding && (
        <RevenueVoidDialog
          businessId={businessId}
          {...voiding}
          onClose={() => setVoiding(null)}
        />
      )}
    </div>
  );
}
