"use client";

import { useUi } from "@/lib/i18n/use-ui";

import { useId, useRef, useState, useTransition } from "react";
import { FileUp, Loader2, Check, AlertCircle } from "lucide-react";
import { parseStatementPdf, importStatementRows } from "../actions";
import type { PreviewTx } from "../actions";
import { fmtTHB } from "@/lib/fiscal";
import { InlineHelp } from "@/components/inline-help";

type Cat = { id: number; name: string; kind: string };

type EditableRow = PreviewTx & {
  selected: boolean;
  categoryId: number | null;
};

export function StatementUpload({
  fiscalMonthId,
  accountId,
  accountName,
  categories,
}: {
  fiscalMonthId: number;
  accountId: number;
  accountName: string;
  categories: Cat[];
}) {
  const { ui } = useUi();
  const fieldId = useId(),
    form = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [scopeNotice, setScopeNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needPassword, setNeedPassword] = useState(false);
  const [wrongPassword, setWrongPassword] = useState(false);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [imported, setImported] = useState<number | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [openingBalance, setOpeningBalance] = useState<number | null>(null);
  const [setOpening, setSetOpening] = useState(false);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [hideDuplicates, setHideDuplicates] = useState(true);

  function onParse(formData: FormData) {
    setError(null);
    setScopeNotice(null);
    setNeedPassword(false);
    setWrongPassword(false);
    setImported(null);
    setSkipped(0);
    setHideDuplicates(true);
    setBatchId(null);
    setRows([]);
    const file = formData.get("file");
    if (file instanceof File && file.size > 4 * 1024 * 1024) {
      setError(ui("statement.webSize"));
      return;
    }
    startTransition(async () => {
      try {
        const result = await parseStatementPdf(formData);
        if (!result.ok) {
          setError(ui(result.message ?? "อ่าน PDF ไม่ได้"));
          if (result.needPassword) setNeedPassword(true);
          if (result.wrongPassword) setWrongPassword(true);
          setRows([]);
          return;
        }
        if (!result.batchId) {
          setError(ui("statement.errExpired"));
          return;
        }
        setBatchId(result.batchId);
        setSourceName(file instanceof File ? file.name : "");
        setScopeNotice(
          result.selectedFileRows !== undefined &&
            result.totalFileRows !== undefined &&
            result.selectedFileRows < result.totalFileRows
            ? ui("statement.scope {v0} {v1}", {
                v0: result.selectedFileRows,
                v1: result.totalFileRows,
              })
            : result.scopeNotice
              ? ui(result.scopeNotice)
              : null
        );
        setRows(
          result.preview.map((r) => ({
            ...r,
            selected: (r.deposit > 0 || r.withdraw > 0) && !r.duplicate,
            categoryId: r.suggestedCategoryId,
          }))
        );
        setOpeningBalance(result.openingBalance ?? null);
        setSetOpening(false);
        if (result.preview.length === 0) {
          setError(ui("ไม่พบรายการใน PDF นี้ — รูปแบบไฟล์อาจไม่รองรับ"));
        }
      } catch {
        setError(ui("statement.errInput"));
      }
    });
  }

  function onImport() {
    setError(null);
    setImported(null);
    setSkipped(0);
    const selectedRows = rows.filter((r) => r.selected);
    if (!batchId) {
      setError(ui("statement.errExpired"));
      return;
    }
    if (selectedRows.length === 0) {
      setError(ui("กรุณาเลือกอย่างน้อย 1 รายการ"));
      return;
    }
    startTransition(async () => {
      try {
        const result = await importStatementRows({
          batchId,
          fiscalMonthId,
          accountId,
          setOpening: setOpening && openingBalance != null,
          openingConfirmed: setOpening && openingBalance != null,
          openingBalance,
          rows: selectedRows.map((r) => ({
            idx: r.idx,
            date: r.date,
            time: r.time,
            description: r.description.slice(0, 1000) || ui("ไม่มีรายละเอียด"),
            deposit: r.deposit,
            withdraw: r.withdraw,
            balance: r.balance,
            channel: (r.channel ?? "").slice(0, 500),
            note: "",
            categoryId: r.categoryId,
          })),
        });
        if (result.ok) {
          setImported(result.inserted);
          setSkipped(result.skipped ?? 0);
          setRows([]);
          setBatchId(null);
          setSourceName("");
          form.current?.reset();
        } else {
          setError(ui(result.message ?? "บันทึกไม่สำเร็จ"));
        }
      } catch {
        setError(ui("revenue.errSave"));
      }
    });
  }

  function updateRow(idx: number, patch: Partial<EditableRow>) {
    setRows((prev) =>
      prev.map((r) => (r.idx === idx ? { ...r, ...patch } : r))
    );
  }

  const selectedCount = rows.filter((r) => r.selected).length;
  const dupCount = rows.filter((r) => r.duplicate).length;
  const visibleRows = hideDuplicates ? rows.filter((r) => !r.duplicate) : rows;

  return (
    <fieldset
      disabled={pending}
      className="min-w-0 border-t border-hairline-soft"
    >
      <details className="group">
        <summary className="min-h-11 cursor-pointer px-5 py-3 flex items-center justify-between hover:bg-surface">
          <div className="flex items-center gap-2 text-sm font-medium">
            <FileUp className="h-4 w-4 text-muted-soft" strokeWidth={1.75} />
            {ui("statement.uploadTitle")} {accountName}
          </div>
          <span className="text-xs text-muted group-open:hidden">
            {ui("เปิด ▾")}
          </span>
          <span className="text-xs text-muted hidden group-open:inline">
            {ui("ปิด ▴")}
          </span>
        </summary>

        <div className="px-5 pb-5 pt-2 space-y-4">
          {/* Step 1: Upload */}
          <form
            ref={form}
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              onParse(new FormData(event.currentTarget));
            }}
            className="flex flex-wrap items-end gap-3 rounded-card bg-surface p-3"
          >
            <input type="hidden" name="accountId" value={accountId} />
            <input type="hidden" name="fiscalMonthId" value={fiscalMonthId} />
            <div className="w-full min-w-0 sm:flex-1 sm:min-w-[240px]">
              <label
                htmlFor={`${fieldId}-file`}
                className="block text-xs text-muted mb-1"
              >
                {ui("ไฟล์ Statement (PDF)")}
              </label>
              <input
                type="file"
                id={`${fieldId}-file`}
                name="file"
                accept="application/pdf,.pdf"
                required
                className="block min-h-11 w-full text-xs file:mr-3 file:min-h-11 file:px-3 file:rounded-pill file:border-0 file:bg-ink file:text-canvas file:cursor-pointer"
              />
            </div>
            <div className="w-full min-w-0 sm:w-48">
              <label
                htmlFor={`${fieldId}-password`}
                className="block text-xs text-muted mb-1"
              >
                {ui("รหัสผ่าน PDF")}
              </label>
              <input
                type="password"
                id={`${fieldId}-password`}
                name="password"
                placeholder={ui("รหัสเปิดไฟล์จากธนาคาร")}
                autoComplete="off"
                className="block min-h-11 w-full rounded-pill border border-hairline bg-canvas px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-pill bg-ink px-4 py-2 text-xs font-medium text-canvas disabled:opacity-50"
            >
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileUp className="h-3.5 w-3.5" />
              )}{" "}
              {ui("อ่าน PDF")}
            </button>
          </form>

          <p className="text-xs text-muted">{ui("statement.webSizeHint")}</p>
          <InlineHelp title={ui("statement.passwordHelp")}>
            <p>
              {ui(
                "กรุงเทพ: ใช้วันเดือนปีเกิดตามที่ธนาคารกำหนด • กรุงไทย: ใช้เลขบัตรประชาชนเจ้าของบัญชี • ธนาคารอื่นตรวจวิธีตั้งรหัสในอีเมล Statement"
              )}
            </p>
          </InlineHelp>
          {scopeNotice && rows.length > 0 && (
            <p
              role="status"
              className="rounded-card border border-hairline bg-surface p-3 text-xs"
            >
              {ui(scopeNotice)}
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-card border border-red-200 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <div>
                <p>{ui(error)}</p>
                {needPassword && (
                  <div className="mt-1 text-red-700/80">
                    {ui(
                      "กรุงเทพใช้วันเดือนปีเกิดตามที่ธนาคารกำหนด กรุงไทยใช้เลขบัตรประชาชน ส่วนธนาคารอื่นให้ตรวจรหัสในอีเมล Statement"
                    )}
                  </div>
                )}
                {wrongPassword && (
                  <div className="mt-1 text-red-700/80">
                    {ui("รหัสผ่านผิด — โปรดตรวจสอบและลองอีกครั้ง")}
                  </div>
                )}
              </div>
            </div>
          )}

          {imported != null && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-card border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>
                {ui("บันทึก")} {imported} {ui("รายการเรียบร้อย")}{" "}
                {skipped > 0 && (
                  <span className="text-emerald-700/80">
                    {ui("— ข้ามรายการซ้ำ")} {skipped}{" "}
                    {ui("รายการ (กันยอดเบิ้ล)")}
                  </span>
                )}
              </span>
            </div>
          )}

          {/* Step 2: Preview table */}
          {rows.length > 0 && (
            <div className="space-y-2">
              <p className="break-words text-xs text-muted">
                {ui("statement.tracked {v0}", { v0: sourceName })}
              </p>
              {/* Opening balance from the statement */}
              {openingBalance != null && (
                <label className="flex items-start gap-2 rounded-card border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={setOpening}
                    onChange={(e) => setSetOpening(e.target.checked)}
                    className="mt-0.5 accent-sky-600"
                  />
                  <span>
                    {ui("statement.openingConfirm {v0}", {
                      v0: fmtTHB(openingBalance),
                    })}
                    <span className="mt-1 block">
                      {ui("statement.openingHint")}
                    </span>
                  </span>
                </label>
              )}
              {dupCount > 0 && (
                <div className="flex items-start justify-between gap-3 rounded-card border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <span>
                    {ui("ตัดรายการซ้ำออก")} <strong>{dupCount}</strong>{" "}
                    {ui(
                      "รายการ (เคยนำเข้าแล้ว หรือซ้ำกันในไฟล์) — ระบบไม่ติ๊กเลือกให้นำเข้า"
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHideDuplicates((v) => !v)}
                    className="min-h-11 shrink-0 underline hover:text-amber-950"
                  >
                    {hideDuplicates ? ui("แสดงรายการซ้ำ") : ui("ซ่อนรายการซ้ำ")}
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="text-xs text-muted">
                  {ui("พบ")} {rows.length} {ui("รายการ")}{" "}
                  {dupCount > 0 && ui("(ซ้ำ {v0})", { v0: dupCount })}{" "}
                  {ui("— เลือก")} {selectedCount}{" "}
                  {ui("รายการ ✓ ตรวจสอบและแก้หมวดก่อนยืนยัน")}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) =>
                        prev.map((r) => ({ ...r, selected: !r.duplicate }))
                      )
                    }
                    className="min-h-11 text-xs text-ink/75 underline hover:text-ink"
                  >
                    {ui("เลือกทั้งหมด")}
                  </button>
                  <span className="text-muted-soft">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) =>
                        prev.map((r) => ({ ...r, selected: false }))
                      )
                    }
                    className="min-h-11 text-xs text-ink/75 underline hover:text-ink"
                  >
                    {ui("ล้างการเลือก")}
                  </button>
                  <span className="text-muted-soft">·</span>
                  <button
                    type="button"
                    onClick={() => setRows([])}
                    className="min-h-11 text-xs text-red-600 underline hover:text-red-700"
                  >
                    {ui("ยกเลิก")}
                  </button>
                </div>
              </div>

              {visibleRows.length > 0 ? (
                <div className="overflow-x-auto rounded-card border border-hairline">
                  <table className="w-full text-xs">
                    <thead className="bg-surface text-left">
                      <tr>
                        <th className="px-2 py-2 font-medium w-10">
                          {ui("เลือก")}
                        </th>
                        <th className="px-2 py-2 font-medium">
                          {ui("วันที่")}
                        </th>
                        <th className="px-2 py-2 font-medium">
                          {ui("รายการ")}
                        </th>
                        <th className="px-2 py-2 font-medium text-right">
                          {ui("ฝาก")}
                        </th>
                        <th className="px-2 py-2 font-medium text-right">
                          {ui("ถอน")}
                        </th>
                        <th className="px-2 py-2 font-medium">
                          {ui("ช่องทาง")}
                        </th>
                        <th className="px-2 py-2 font-medium">{ui("หมวด")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline-soft">
                      {visibleRows.map((r) => (
                        <tr
                          key={r.idx}
                          className={
                            r.duplicate
                              ? "bg-amber-50/50 text-muted-soft"
                              : r.selected
                                ? ""
                                : "bg-surface/50 text-muted-soft opacity-60"
                          }
                        >
                          <td className="px-2 py-1.5">
                            <input
                              type="checkbox"
                              aria-label={`${ui("เลือก")} ${r.idx + 1}`}
                              checked={r.selected}
                              onChange={(e) =>
                                updateRow(r.idx, { selected: e.target.checked })
                              }
                              className="accent-ink"
                            />
                            {r.duplicate && (
                              <div className="mt-0.5 text-[10px] font-medium text-amber-700">
                                {ui("ซ้ำ")}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="date"
                              aria-label={`${ui("วันที่")} ${r.idx + 1}`}
                              value={r.date}
                              onChange={(e) =>
                                updateRow(r.idx, { date: e.target.value })
                              }
                              disabled={!r.selected}
                              className="min-h-11 rounded border border-hairline-soft bg-canvas px-1 py-0.5 text-xs w-32"
                            />
                            {r.time && (
                              <div className="mt-0.5 text-[10px] text-muted-soft tabular-nums">
                                {r.time} {ui("น.")}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-1.5 min-w-[200px]">
                            <input
                              type="text"
                              aria-label={`${ui("รายการ")} ${r.idx + 1}`}
                              value={r.description}
                              onChange={(e) =>
                                updateRow(r.idx, {
                                  description: e.target.value,
                                })
                              }
                              disabled={!r.selected}
                              className="min-h-11 w-full rounded border border-hairline-soft bg-canvas px-1 py-0.5 text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-emerald-700">
                            {r.deposit > 0 ? fmtTHB(r.deposit) : "-"}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-red-700">
                            {r.withdraw > 0 ? fmtTHB(r.withdraw) : "-"}
                          </td>
                          <td className="px-2 py-1.5 text-muted text-xs">
                            {r.channel ?? "-"}
                          </td>
                          <td className="px-2 py-1.5 min-w-[180px]">
                            <select
                              aria-label={`${ui("หมวด")} ${r.idx + 1}`}
                              value={r.categoryId ?? ""}
                              onChange={(e) =>
                                updateRow(r.idx, {
                                  categoryId: e.target.value
                                    ? Number(e.target.value)
                                    : null,
                                })
                              }
                              disabled={!r.selected}
                              className="min-h-11 w-full rounded border border-hairline-soft bg-canvas px-1 py-0.5 text-xs"
                            >
                              <option value="">{ui("— ไม่ระบุ —")}</option>
                              {categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-card border border-hairline bg-surface/40 px-4 py-6 text-center text-xs text-muted">
                  {ui(
                    "ทุกรายการในไฟล์นี้เคยนำเข้าแล้ว — ไม่มีรายการใหม่ให้บันทึก"
                  )}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onImport}
                  disabled={pending || selectedCount === 0}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-pill bg-ink px-4 py-1.5 text-xs font-medium text-canvas disabled:opacity-50"
                >
                  {pending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}{" "}
                  {ui("ยืนยันนำเข้า")} {selectedCount} {ui("รายการ")}
                </button>
              </div>
            </div>
          )}
        </div>
      </details>
    </fieldset>
  );
}
