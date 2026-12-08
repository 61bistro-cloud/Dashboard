"use client";

import { useUi } from "@/lib/i18n/use-ui";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  MessageCircle,
  Loader2,
  Check,
  Copy,
  Unlink,
  ChevronDown,
} from "lucide-react";
import { saveLineConfig, disconnectLine } from "../actions";
import { InlineHelp } from "@/components/inline-help";

export function LineConfig({
  configured,
  webhookUrl,
  storageReady = true,
}: {
  configured: boolean;
  webhookUrl: string;
  storageReady?: boolean;
}) {
  const { ui } = useUi();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function save() {
    setMsg(null);
    setErr(null);
    if (!secret && !token) {
      setErr(ui("กรอก Channel secret และ/หรือ Access token"));
      return;
    }
    startTransition(async () => {
      const r = await saveLineConfig({
        channelSecret: secret,
        channelToken: token,
      });
      if (r.ok) {
        setMsg(ui("บันทึกการตั้งค่า LINE แล้ว"));
        setSecret("");
        setToken("");
        router.refresh();
      } else setErr(r.message ?? ui("บันทึกไม่สำเร็จ"));
    });
  }

  return (
    <section
      aria-labelledby="line-connection-title"
      className="space-y-4 rounded-card border border-hairline bg-canvas p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="line-connection-title"
          className="flex items-center gap-2 font-semibold"
        >
          <MessageCircle className="h-4 w-4 text-success" strokeWidth={1.75} />
          {ui("รับเอกสารผ่าน LINE")}
        </h2>
        <span className="rounded-pill bg-surface px-2.5 py-1 text-xs text-muted">
          {ui(configured ? "ตั้งค่าแล้ว" : "ยังไม่ตั้งค่า")}
        </span>
      </div>
      <p className="text-sm text-muted">
        {ui("ส่งสลิปหรือใบเสร็จในแชต ระบบจะเก็บไฟล์ในเดือนปัจจุบัน")}
      </p>
      {!storageReady && (
        <p className="rounded-input bg-surface p-3 text-xs text-muted">
          {ui(
            "เชื่อมต่อ Google Drive และสร้างพื้นที่เก็บเอกสารก่อนรับไฟล์จาก LINE"
          )}
        </p>
      )}

      <details
        open={!configured && storageReady}
        className="group/line-settings rounded-input border border-hairline"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
          {ui(configured ? "แก้ไขการเชื่อมต่อ LINE" : "เชื่อมต่อ LINE")}
          <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open/line-settings:rotate-180" />
        </summary>
        <div className="space-y-4 border-t border-hairline p-3">
          <div className="space-y-1 text-xs">
            <p className="text-muted">
              {ui("ลิงก์ Webhook สำหรับ LINE Developers")}
            </p>
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={webhookUrl}
                aria-label={ui("ลิงก์ Webhook สำหรับ LINE Developers")}
                className="min-w-0 flex-1 rounded-input border border-hairline bg-surface px-2 py-2 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(webhookUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-hairline px-3 py-2 hover:bg-surface"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {ui(copied ? "คัดลอกแล้ว" : "คัดลอก")}
              </button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">
              <span className="mb-1 block text-muted">
                {ui("Channel secret")}
              </span>
              <input
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={ui(
                  configured ? "เว้นว่างเพื่อใช้ค่าเดิม" : "วาง Channel secret"
                )}
                autoComplete="off"
                className="w-full rounded-input border border-hairline bg-canvas px-3 py-2"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-muted">
                {ui("Channel access token (long-lived)")}
              </span>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={ui(
                  configured ? "เว้นว่างเพื่อใช้ค่าเดิม" : "วาง Access token"
                )}
                autoComplete="off"
                className="w-full rounded-input border border-hairline bg-canvas px-3 py-2"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={save}
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-pill bg-ink px-4 py-2 text-xs font-medium text-canvas disabled:opacity-50"
            >
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {ui("บันทึก")}
            </button>
            {configured && (
              <button
                type="button"
                onClick={() =>
                  startTransition(async () => {
                    await disconnectLine();
                    router.refresh();
                  })
                }
                disabled={pending}
                className="inline-flex items-center gap-1.5 rounded-pill px-3 py-2 text-xs text-danger hover:bg-surface disabled:opacity-50"
              >
                <Unlink className="h-3.5 w-3.5" />
                {ui("ลบการตั้งค่า")}
              </button>
            )}
          </div>
        </div>
      </details>

      <InlineHelp title={ui("วิธีเชื่อมต่อและส่งเอกสารผ่าน LINE")}>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            {ui("เปิด LINE Developers แล้วเลือกช่องทาง Messaging API ของร้าน")}
          </li>
          <li>
            {ui(
              "เปิดใช้ Webhook วางลิงก์จากหน้านี้ แล้วกรอก Channel secret และ Access token เพื่อบันทึก"
            )}
          </li>
          <li>{ui("อนุญาตให้บอตเข้ากลุ่ม แล้วเชิญบอตเข้ากลุ่มของร้าน")}</li>
          <li>
            {ui("ส่งสลิปหรือใบเสร็จเป็นรูปในแชต รูปในอัลบั้มจะไม่ถูกนำเข้า")}
          </li>
        </ol>
        <p className="mt-3">
          {ui(
            "ไฟล์จาก LINE จะเข้าเดือนปัจจุบัน หากเป็นเอกสารเดือนเก่า ให้อัปโหลดจากหน้านี้และเลือกเดือนเอง"
          )}
        </p>
      </InlineHelp>
      {msg && (
        <p
          role="status"
          className="flex items-center gap-1.5 text-xs text-success"
        >
          <Check className="h-3.5 w-3.5" />
          {ui(msg)}
        </p>
      )}
      {err && (
        <p role="alert" className="text-xs text-danger">
          {ui(err)}
        </p>
      )}
    </section>
  );
}
