"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useUi } from "@/lib/i18n/use-ui";
import { bankDate } from "@/lib/revenue";
import type { ManualSaleView } from "@/lib/revenue-data";
import { createManualSale, editManualSale } from "@/app/(app)/sales/actions";
import { RevenueDialog, inputClass, primaryClass } from "./action-dialog";
export type SalesMonth = {
  id: number;
  calendarYear: number;
  calendarMonth: number;
};
export function SaleEditor({
  businessId,
  months,
  defaultDate,
  sale,
  bank,
  onClose,
  onSaved,
}: {
  businessId: number;
  months: SalesMonth[];
  defaultDate: string;
  sale?: ManualSaleView;
  bank?: { id: number; date: string; available: number };
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { ui } = useUi();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const [receiptId] = useState(() => crypto.randomUUID());
  const [date, setDate] = useState(sale?.saleDate ?? defaultDate);
  const [amount, setAmount] = useState(
    sale ? String(sale.amount) : bank ? String(bank.available) : ""
  );
  const [customer, setCustomer] = useState(sale?.customerName ?? "");
  const [reference, setReference] = useState(sale?.reference ?? "");
  const [note, setNote] = useState(sale?.note ?? "");
  const [channel, setChannel] = useState(
    sale?.channel ?? (bank ? "TRANSFER" : "CASH")
  );
  const [vat, setVat] = useState((sale?.vat ?? 0) > 0);
  const [state, setState] = useState(bank ? "PARTIAL" : "PAID");
  const [paid, setPaid] = useState(bank ? String(bank.available) : "");
  const [deduction, setDeduction] = useState("");
  const [receivedDate, setReceivedDate] = useState(bank?.date ?? defaultDate);
  const [confirmed, setConfirmed] = useState(false);
  const locked = !!sale?.receipts.length;
  const today = bankDate(new Date());
  return (
    <RevenueDialog
      title={ui(sale ? "revenue.editSale" : "revenue.addSale")}
      onClose={onClose}
      busy={pending}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          setError("");
          start(async () => {
            try {
              const month = months.find(
                (m) =>
                  `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
                  date.slice(0, 7)
              );
              if (!month) {
                setError(ui("revenue.errMonth"));
                return;
              }
              const fields = {
                businessId,
                id: sale?.id ?? requestId,
                fiscalMonthId: month.id,
                saleDate: date,
                amount,
                vatIncluded: vat,
                customerName: customer,
                reference,
                channel: channel as "CASH" | "TRANSFER" | "DELIVERY" | "OTHER",
                note,
              };
              const result = sale
                ? await editManualSale({ ...fields, revision: sale.revision })
                : await createManualSale({
                    ...fields,
                    confirmedBankSale: !!bank && confirmed,
                    ...(state !== "UNPAID"
                      ? {
                          initialReceipt: {
                            id: receiptId,
                            amount: state === "PAID" ? amount : paid,
                            deduction: deduction || "0",
                            receivedDate: bank?.date ?? receivedDate,
                            method: channel as
                              | "CASH"
                              | "TRANSFER"
                              | "DELIVERY"
                              | "OTHER",
                            note: "",
                            ...(bank ? { bankTransactionId: bank.id } : {}),
                          },
                        }
                      : {}),
                  });
              if (!result.ok) {
                setError(ui(result.message));
                return;
              }
              onSaved?.();
              onClose();
              if (!bank && date.slice(0, 7) !== defaultDate.slice(0, 7))
                router.push(`/pos-sales?month=${month.id}`);
              else router.refresh();
            } catch {
              setError(ui("revenue.errSave"));
            }
          });
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label>
            {ui("revenue.saleDate")}
            <input
              required
              type="date"
              value={date}
              max={today}
              disabled={pending || locked}
              onChange={(e) => {
                setDate(e.target.value);
                if (!sale && !bank && receivedDate === date)
                  setReceivedDate(e.target.value);
              }}
              className={inputClass}
            />
          </label>
          <label>
            {ui("revenue.saleTotal")}
            <input
              required
              inputMode="decimal"
              value={amount}
              disabled={pending || locked}
              onChange={(e) => setAmount(e.target.value)}
              className={inputClass}
              placeholder="0.00"
            />
          </label>
        </div>
        <label className="block">
          {ui("revenue.customer")}
          <input
            value={customer}
            disabled={pending}
            onChange={(e) => setCustomer(e.target.value)}
            maxLength={120}
            className={inputClass}
          />
        </label>
        <label className="block">
          {ui("ช่องทาง")}
          <select
            value={channel}
            disabled={pending}
            onChange={(e) => setChannel(e.target.value)}
            className={inputClass}
          >
            {["CASH", "TRANSFER", "DELIVERY", "OTHER"].map((c) => (
              <option key={c} value={c}>
                {ui("revenue.channel." + c)}
              </option>
            ))}
          </select>
        </label>
        {!sale && (
          <fieldset className="space-y-3 rounded-input border border-hairline p-3">
            <legend className="px-1 text-sm font-medium">
              {ui("revenue.paymentState")}
            </legend>
            {!bank && (
              <select
                aria-label={ui("revenue.paymentState")}
                className={inputClass}
                value={state}
                disabled={pending}
                onChange={(e) => setState(e.target.value)}
              >
                {["PAID", "UNPAID", "PARTIAL"].map((s) => (
                  <option key={s} value={s}>
                    {ui("revenue.status." + s)}
                  </option>
                ))}
              </select>
            )}
            {state !== "UNPAID" && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {state === "PARTIAL" && (
                    <label>
                      {ui("revenue.receivedAmount")}
                      <input
                        required
                        inputMode="decimal"
                        value={paid}
                        disabled={pending}
                        onChange={(e) => setPaid(e.target.value)}
                        className={inputClass}
                      />
                    </label>
                  )}
                  <label>
                    {ui("revenue.receivedDate")}
                    <input
                      required
                      type="date"
                      max={today}
                      value={bank?.date ?? receivedDate}
                      disabled={pending || !!bank}
                      onChange={(e) => setReceivedDate(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                </div>
                <details>
                  <summary className="cursor-pointer py-2 text-xs text-muted">
                    {ui("revenue.withheldFee")}
                  </summary>
                  <input
                    aria-label={ui("revenue.withheldFee")}
                    inputMode="decimal"
                    value={deduction}
                    onChange={(e) => setDeduction(e.target.value)}
                    disabled={pending}
                    className={inputClass}
                    placeholder="0.00"
                  />
                  <p className="mt-2 text-xs text-muted">
                    {ui("revenue.feeHelp")}
                  </p>
                </details>
              </>
            )}
          </fieldset>
        )}
        <details>
          <summary className="cursor-pointer py-2 text-sm">
            {ui("revenue.moreDetails")}
          </summary>
          <div className="space-y-3 pt-2">
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={vat}
                onChange={(e) => setVat(e.target.checked)}
                disabled={pending || locked}
              />
              {ui("revenue.vatIncluded")}
            </label>
            <label className="block">
              {ui("revenue.reference")}
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                disabled={pending}
                maxLength={100}
                className={inputClass}
              />
            </label>
            <label className="block">
              {ui("หมายเหตุ")}
              <textarea
                value={note}
                disabled={pending}
                onChange={(e) => setNote(e.target.value)}
                maxLength={1000}
                className={inputClass}
              />
            </label>
          </div>
        </details>
        {locked && (
          <p className="text-xs text-muted">{ui("revenue.lockedSaleHelp")}</p>
        )}
        {bank && (
          <label className="flex items-start gap-2 text-sm">
            <input
              required
              type="checkbox"
              className="mt-1"
              checked={confirmed}
              disabled={pending}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>{ui("revenue.confirmBankSale")}</span>
          </label>
        )}
        <p className="text-xs text-muted">{ui("revenue.saleDateHelp")}</p>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={pending || (!!bank && !confirmed)}
            className={primaryClass}
          >
            {ui(pending ? "กำลังบันทึก…" : "บันทึก")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className="min-h-11 px-3 text-sm"
          >
            {ui("ยกเลิก")}
          </button>
        </div>
      </form>
    </RevenueDialog>
  );
}
