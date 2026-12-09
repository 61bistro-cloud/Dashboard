"use client";
import { useState } from "react";
import { useUi } from "@/lib/i18n/use-ui";
import { BankSalesReceiptButton } from "./bank-receipts";
import type { SalesMonth } from "./sale-editor";
export function BankReceiptList({
  businessId,
  accountName,
  rows,
  months,
  canCreateManual,
}: {
  businessId: number;
  accountName: string;
  rows: {
    id: number;
    date: string;
    description: string;
    deposit: number;
    matched: number;
    isTransfer: boolean;
  }[];
  months: SalesMonth[];
  canCreateManual: boolean;
}) {
  const { ui } = useUi();
  const [all, setAll] = useState(false);
  const [page, setPage] = useState(1);
  const visible = rows.filter(
    (r) => all || (!r.isTransfer && r.matched < r.deposit)
  );
  return (
    <section className="overflow-hidden rounded-card border border-hairline">
      <header className="space-y-2 border-b border-hairline p-4">
        <h2 className="text-sm font-semibold">
          {ui("revenue.creditList")} · {accountName}
        </h2>
        <label className="flex min-h-11 items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => {
              setAll(e.target.checked);
              setPage(1);
            }}
          />
          {ui("revenue.showAllCredits")}
        </label>
      </header>
      {visible.length === 0 ? (
        <p className="p-4 text-sm text-muted">
          {ui("revenue.noPendingCredits")}
        </p>
      ) : (
        <div className="divide-y divide-hairline">
          {visible.slice((page - 1) * 20, page * 20).map((row) => (
            <article
              key={row.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-xs text-muted">{row.date.slice(0, 10)}</p>
                <p className="mt-1 break-words text-sm">{row.description}</p>
                <p className="mt-1 font-semibold tabular-nums">
                  {row.deposit.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
              </div>
              <div className="shrink-0">
                <BankSalesReceiptButton
                  businessId={businessId}
                  bankTransactionId={row.id}
                  deposit={row.deposit}
                  matchedAmount={row.matched}
                  months={months}
                  canCreateManual={canCreateManual}
                />
              </div>
            </article>
          ))}
        </div>
      )}
      {visible.length > 20 && (
        <footer className="flex items-center justify-between border-t border-hairline p-3 text-sm">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="min-h-11 px-3 disabled:opacity-40"
          >
            {ui("ก่อนหน้า")}
          </button>
          <span>
            {page} / {Math.ceil(visible.length / 20)}
          </span>
          <button
            type="button"
            disabled={page >= Math.ceil(visible.length / 20)}
            onClick={() => setPage((p) => p + 1)}
            className="min-h-11 px-3 disabled:opacity-40"
          >
            {ui("ถัดไป")}
          </button>
        </footer>
      )}
    </section>
  );
}
