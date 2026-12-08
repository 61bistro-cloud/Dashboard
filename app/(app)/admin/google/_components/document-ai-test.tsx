"use client";
import { useState, useTransition } from "react";
import { useUi } from "@/lib/i18n/use-ui";
import { testDocumentAi } from "../document-actions";
export function DocumentAiTest({
  businessId,
  enabled,
}: {
  businessId: number;
  enabled: boolean;
}) {
  const { ui } = useUi();
  const [pending, start] = useTransition(),
    [status, setStatus] = useState("");
  const labels: Record<string, string> = {
    complete: "ผู้ช่วยอ่านเอกสารพร้อมใช้งาน",
    not_configured: "ผู้ช่วยยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ",
    not_enabled: "ผู้ช่วยยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ",
    invalid: "ผู้ช่วยยังอ่านไม่สำเร็จ กรุณาตรวจเอกสารด้วยตัวเอง",
    unavailable: "ผู้ช่วยยังอ่านไม่สำเร็จ กรุณาตรวจเอกสารด้วยตัวเอง",
    forbidden: "ไม่มีสิทธิ์ทดสอบ AI",
  };
  return (
    <div className="space-y-2">
      <button
        className="rounded-pill border border-hairline px-3 py-2 text-xs disabled:opacity-50"
        type="button"
        disabled={!enabled || pending}
        onClick={() =>
          start(async () => {
            try {
              const r = await testDocumentAi(businessId);
              setStatus(r.status);
            } catch {
              setStatus("unavailable");
            }
          })
        }
      >
        {ui(pending ? "กำลังทดสอบ..." : "ทดลองด้วยข้อมูลตัวอย่าง")}
      </button>
      <p className="text-xs text-muted">
        {ui("การทดลองใช้ข้อมูลสมมติ ไม่ใช้เอกสารจริงของร้าน")}
      </p>
      {status && (
        <p role="status" className="text-xs">
          {ui(labels[status] ?? labels.unavailable)}
        </p>
      )}
    </div>
  );
}
