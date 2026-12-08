"use client";
import { displayMonth } from "@/lib/i18n/core";

import { useUi } from "@/lib/i18n/use-ui";
import { InlineHelp } from "@/components/inline-help";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Loader2, Check, AlertCircle } from "lucide-react";
import { uploadEvidenceFile } from "../actions";
import {
  uploadEvidenceQueue,
  type EvidenceUploadItem,
  type EvidenceUploadContext,
} from "@/lib/evidence-upload";

type Month = { id: number; label: string };
export function EvidenceUpload({
  businessId,
  months,
  disabled,
  onBusy,
}: {
  businessId: number;
  months: Month[];
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const { ui, uiLocale } = useUi();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [items, setItems] = useState<EvidenceUploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<"SLIP" | "BILL">("SLIP");
  const [monthId, setMonthId] = useState("");
  const [context, setContext] = useState<EvidenceUploadContext | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const successCount = items.filter((item) => item.status === "success").length;
  const errorCount = items.filter((item) => item.status === "error").length;
  const completedCount = successCount + errorCount;
  const locked = busy || disabled || context !== null;

  async function start(retry = false) {
    if (running.current || disabled || !items.length) return;
    const selectedContext = context ?? {
      businessId,
      kind,
      fiscalMonthId: monthId,
    };
    if (!selectedContext.fiscalMonthId) {
      setError(ui("กรุณาเลือกเดือนของหลักฐานชุดนี้"));
      return;
    }
    const queue = retry
      ? items.filter((item) => item.status === "error")
      : items;
    if (!queue.length) return;
    const queuedIds = new Set(queue.map((item) => item.id));
    setItems((previous) =>
      previous.map((item) =>
        queuedIds.has(item.id)
          ? { ...item, status: "pending", message: undefined }
          : item
      )
    );
    running.current = true;
    setBusy(true);
    onBusy(true);
    setError(null);
    setMessage(null);
    setContext(selectedContext);
    try {
      const result = await uploadEvidenceQueue(
        queue,
        selectedContext,
        uploadEvidenceFile,
        (id, status, message) => {
          setItems((previous) =>
            previous.map((item) =>
              item.id === id ? { ...item, status, message } : item
            )
          );
        }
      );
      setMessage(ui("อัปโหลดเสร็จแล้ว"));
      if (result.succeeded > 0) router.refresh();
    } finally {
      running.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
      className="rounded-card border border-hairline bg-surface/50 p-3 space-y-3"
    >
      <h3 className="flex items-center gap-2 text-xs font-medium">
        <Upload className="h-3.5 w-3.5" />
        {ui("อัปโหลดหลักฐาน")}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">
          <span className="block text-muted mb-1">{ui("ประเภทเอกสาร")}</span>
          <select
            value={kind}
            disabled={locked}
            onChange={(event) => setKind(event.target.value as "SLIP" | "BILL")}
            className="rounded border border-hairline-soft bg-canvas px-2 py-1"
          >
            <option value="SLIP">{ui("หลักฐานการโอน (สลิป)")}</option>
            <option value="BILL">{ui("บิลซื้อ")}</option>
          </select>
        </label>
        <label className="text-xs">
          <span className="block text-muted mb-1">{ui("เดือนของเอกสาร")}</span>
          <select
            value={monthId}
            required
            disabled={locked}
            onChange={(event) => setMonthId(event.target.value)}
            className="rounded border border-hairline-soft bg-canvas px-2 py-1"
          >
            <option value="">{ui("— เลือกเดือน —")}</option>
            {months.map((month) => (
              <option key={month.id} value={month.id}>
                {displayMonth(month.label, uiLocale)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs flex-1 min-w-[200px]">
          <span className="block text-muted mb-1">{ui("ไฟล์หลักฐาน")}</span>
          <input
            ref={input}
            type="file"
            multiple
            accept="image/*,application/pdf"
            disabled={locked}
            onChange={(event) => {
              setItems(
                Array.from(event.target.files ?? []).map((file) => ({
                  id: crypto.randomUUID(),
                  file,
                  status: "pending",
                }))
              );
              setMessage(null);
              setError(null);
            }}
            aria-label={ui("เลือกไฟล์หลักฐาน")}
            className="peer sr-only"
          />
          <span
            className={
              "inline-flex cursor-pointer items-center rounded-pill border border-hairline bg-canvas px-3 py-2 peer-focus-visible:outline-2 peer-focus-visible:outline-ink " +
              (locked ? "opacity-50" : "hover:bg-surface")
            }
          >
            {ui("เลือกไฟล์")}
          </span>
          <span className="ml-2 text-muted">
            {items.length
              ? ui("เลือกแล้ว {v0} ไฟล์", { v0: items.length })
              : ui("ยังไม่เลือกไฟล์")}
          </span>
        </label>
        {!context && (
          <button
            type="submit"
            disabled={busy || disabled || items.length === 0 || !monthId}
            className="inline-flex items-center gap-1.5 rounded-pill bg-ink text-canvas px-4 py-1.5 text-xs disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" /> {ui("อัปโหลด")}{" "}
            {items.length
              ? ui("ทั้งหมด {v0} ไฟล์", { v0: items.length })
              : ui("ทั้งหมด")}
          </button>
        )}
        {context && !busy && errorCount > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => void start(true)}
            className="rounded-pill border border-hairline px-3 py-1.5 text-xs disabled:opacity-50"
          >
            {ui("ลองใหม่เฉพาะที่ไม่สำเร็จ (")}
            {errorCount})
          </button>
        )}
        {context && !busy && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setContext(null);
              setItems([]);
              setMessage(null);
              setError(null);
              if (input.current) input.current.value = "";
            }}
            className="rounded-pill border border-hairline px-3 py-1.5 text-xs disabled:opacity-50"
          >
            {ui("เลือกไฟล์ชุดใหม่")}
          </button>
        )}
      </div>
      <p className="text-xs text-muted">
        {ui("ทุกไฟล์ใช้เดือนและประเภทเดียวกัน • ไม่เกิน 4 MB ต่อไฟล์")}
      </p>
      <InlineHelp title={ui("วิธีอัปโหลดหลายไฟล์")}>
        <ol className="list-decimal space-y-2 pl-5">
          <li>{ui("เลือกเดือนและประเภทให้ตรงกับเอกสารชุดนี้")}</li>
          <li>
            {ui(
              "เลือกรูปหรือ PDF ได้หลายไฟล์ บนคอมพิวเตอร์ใช้ Ctrl, Cmd หรือ Shift เพื่อเลือกพร้อมกัน"
            )}
          </li>
          <li>
            {ui(
              "กดอัปโหลด แล้วเปิดหน้านี้ไว้จนเสร็จ หากบางไฟล์ไม่สำเร็จให้ลองใหม่เฉพาะไฟล์นั้น"
            )}
          </li>
        </ol>
        <p className="mt-3">
          {ui("เดือนที่จัดเก็บยึดตามเดือนที่คุณเลือก ไม่ได้อ่านจากวันที่ในรูป")}
        </p>
      </InlineHelp>
      {busy && (
        <div role="status" className="text-xs space-y-2">
          <p className="flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {ui("ดำเนินการ")}{" "}
            {completedCount} / {items.length}{" "}
            {ui("ไฟล์ — โปรดเปิดหน้านี้ไว้จนเสร็จ")}
          </p>
          <progress
            className="w-full"
            value={completedCount}
            max={items.length}
            aria-label={ui("ความคืบหน้าอัปโหลดหลักฐาน")}
          />
        </div>
      )}
      {message && (
        <p role="status" className="text-xs">
          {ui("สำเร็จ {v0} จาก {v1} ไฟล์", {
            v0: successCount,
            v1: items.length,
          })}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {ui(error)}
        </p>
      )}
      {items.length > 0 && (
        <ul
          className="max-h-64 overflow-y-auto divide-y divide-hairline-soft text-xs"
          aria-label={ui("รายการไฟล์อัปโหลด")}
        >
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-2 py-2">
              {item.status === "success" ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              ) : item.status === "error" ? (
                <AlertCircle className="h-3.5 w-3.5 text-red-600 shrink-0" />
              ) : item.status === "uploading" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : null}
              <span className="break-all flex-1">
                {item.file.name}
                {item.message && (
                  <span className="block text-red-600">{ui(item.message)}</span>
                )}
              </span>
              <span className="shrink-0 text-muted">
                {
                  {
                    pending: ui("รออัปโหลด"),
                    uploading: ui("กำลังอัปโหลด"),
                    success: ui("สำเร็จ"),
                    error: ui("ไม่สำเร็จ"),
                  }[item.status]
                }
              </span>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
