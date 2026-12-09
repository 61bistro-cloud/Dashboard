"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useUi } from "@/lib/i18n/use-ui";
import { bankDate } from "@/lib/revenue";
import type { ManualSaleView } from "@/lib/revenue-data";
import {
  receiveManualSale,
  voidManualSale,
  voidSaleReceipt,
  unmatchSalesReceipt,
} from "@/app/(app)/sales/actions";
import { RevenueDialog, inputClass, primaryClass } from "./action-dialog";
export function ReceiptEditor({
  businessId,
  sale,
  onClose,
}: {
  businessId: number;
  sale: ManualSaleView;
  onClose: () => void;
}) {
  const { ui } = useUi();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState(String(sale.remaining));
  const [date, setDate] = useState(bankDate(new Date()));
  const [method, setMethod] = useState("TRANSFER");
  const [deduction, setDeduction] = useState("");
  const [note, setNote] = useState("");
  return (
    <RevenueDialog
      title={ui("revenue.recordReceipt")}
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
              const result = await receiveManualSale({
                businessId,
                id,
                saleId: sale.id,
                amount,
                deduction: deduction || "0",
                receivedDate: date,
                method: method as "CASH" | "TRANSFER" | "DELIVERY" | "OTHER",
                note,
              });
              if (!result.ok) {
                setError(ui(result.message));
                return;
              }
              onClose();
              router.refresh();
            } catch {
              setError(ui("revenue.errSave"));
            }
          });
        }}
      >
        <p className="text-sm text-muted">
          {sale.customerName || sale.reference} · {ui("revenue.remaining")}{" "}
          {sale.remaining.toLocaleString(undefined, {
            minimumFractionDigits: 2,
          })}
        </p>
        <label className="block">
          {ui("revenue.receivedAmount")}
          <input
            required
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={pending}
            className={inputClass}
          />
        </label>
        <label className="block">
          {ui("revenue.receivedDate")}
          <input
            required
            type="date"
            min={sale.saleDate}
            max={bankDate(new Date())}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={pending}
            className={inputClass}
          />
        </label>
        <label className="block">
          {ui("ช่องทาง")}
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            disabled={pending}
            className={inputClass}
          >
            {["CASH", "TRANSFER", "DELIVERY", "OTHER"].map((c) => (
              <option key={c} value={c}>
                {ui("revenue.channel." + c)}
              </option>
            ))}
          </select>
        </label>
        <details>
          <summary className="cursor-pointer py-2 text-sm">
            {ui("revenue.moreDetails")}
          </summary>
          <label className="block">
            {ui("revenue.withheldFee")}
            <input
              inputMode="decimal"
              value={deduction}
              onChange={(e) => setDeduction(e.target.value)}
              disabled={pending}
              className={inputClass}
            />
          </label>
          <p className="my-2 text-xs text-muted">{ui("revenue.feeHelp")}</p>
          <label className="block">
            {ui("หมายเหตุ")}
            <textarea
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
              disabled={pending}
              className={inputClass}
            />
          </label>
        </details>
        <p className="text-xs text-muted">{ui("revenue.receiptHelp")}</p>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" className={primaryClass} disabled={pending}>
          {ui(pending ? "กำลังบันทึก…" : "บันทึก")}
        </button>
      </form>
    </RevenueDialog>
  );
}
export function RevenueVoidDialog({
  businessId,
  id,
  revision,
  kind,
  onClose,
  onSaved,
}: {
  businessId: number;
  id: string;
  revision: number;
  kind: "sale" | "receipt" | "match";
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { ui } = useUi();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return (
    <RevenueDialog
      title={ui(
        kind === "sale"
          ? "revenue.voidSale"
          : kind === "match"
            ? "revenue.unmatch"
            : "revenue.voidReceipt"
      )}
      busy={pending}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          setError("");
          start(async () => {
            try {
              const result = await (
                kind === "sale"
                  ? voidManualSale
                  : kind === "match"
                    ? unmatchSalesReceipt
                    : voidSaleReceipt
              )({ businessId, id, revision, password });
              if (!result.ok) {
                setError(ui(result.message));
                return;
              }
              onSaved?.();
              onClose();
              router.refresh();
            } catch {
              setError(ui("revenue.errSave"));
            }
          });
        }}
      >
        <p className="text-sm text-muted">
          {ui(
            kind === "sale"
              ? "revenue.voidSaleHelp"
              : kind === "match"
                ? "revenue.unmatchHelp"
                : "revenue.voidReceiptHelp"
          )}
        </p>
        <label className="block text-sm">
          {ui("รหัสอนุมัติเจ้าของร้าน")}
          <input
            autoComplete="off"
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={pending}
            className={inputClass}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending} className={primaryClass}>
          {ui("ยืนยัน")}
        </button>
      </form>
    </RevenueDialog>
  );
}
