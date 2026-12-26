import { BUSINESS_TIME_ZONE, calendarMonthLabel } from "@/lib/calendar";
import { DocumentAiTest } from "./_components/document-ai-test";
import { documentAiConfig } from "@/lib/openrouter-documents";
import { displayMonth, dateLocale } from "@/lib/i18n/core";
import { getUi } from "@/lib/i18n/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  CloudCog,
  CheckCircle2,
  Circle,
  FileSpreadsheet,
  FolderTree,
  ExternalLink,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { folderUrl, sheetUrl, googleConfigured } from "@/lib/google";
import { PageHeader } from "@/components/page-header";
import { InlineHelp } from "@/components/inline-help";
import { GooglePanel } from "./_components/google-panel";
import { LineConfig } from "./_components/line-config";
import { inboxEnabled } from "@/lib/inbox-domain";

export const maxDuration = 60;

export default async function GoogleAdminPage() {
  const { ui, uiLocale } = await getUi();
  const session = await auth();
  if (!session) redirect("/sign-in");
  if (session.user.role !== "OWNER") redirect("/");
  const biz = await getCurrentBusiness();
  if (!biz)
    return (
      <div className="p-8">
        <PageHeader icon={CloudCog} title={ui("เชื่อม Google Drive")} />
        <p className="mt-4 text-danger">{ui("ยังไม่มีสิทธิ์เข้าถึงธุรกิจ")}</p>
      </div>
    );

  const [b, months, recent] = await Promise.all([
    prisma.business.findUnique({
      where: { id: biz.id },
      select: {
        googleEmail: true,
        googleRefreshToken: true,
        driveRootFolderId: true,
        masterSheetId: true,
        googleSyncedAt: true,
        lineChannelSecret: true,
      },
    }),
    prisma.fiscalMonth.findMany({
      orderBy: [{ year: { yearBE: "desc" } }, { monthIndex: "asc" }],
      include: { year: true },
    }),
    prisma.driveFile.findMany({
      where: { businessId: biz.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);
  const inboxConnection = inboxEnabled()
    ? await prisma.lineInboxConnection.findUnique({
        where: { businessId: biz.id },
        select: { enabled: true },
      })
    : null;
  const ai = documentAiConfig(biz.id);
  const connected = !!b?.googleRefreshToken;
  const structureReady = !!b?.masterSheetId;
  const available = googleConfigured();
  const operator = session.user.isSystemAdmin === true;
  const monthOpts = months.map((m) => ({
    id: m.id,
    label: calendarMonthLabel(m, uiLocale, "short"),
  }));

  return (
    <div className="mx-auto max-w-[900px] space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader
        icon={CloudCog}
        title={ui("เชื่อมต่อ Google / LINE")}
        description={ui("เก็บสลิปและใบเสร็จ พร้อมรับไฟล์จาก LINE")}
      />

      {!available && (
        <div
          role="alert"
          className="rounded-card border border-hairline bg-surface p-4 text-sm"
        >
          {ui("การเชื่อมต่อ Google ยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ")}
        </div>
      )}

      <section
        aria-labelledby="google-connection-title"
        className="space-y-4 rounded-card border border-hairline bg-canvas p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="google-connection-title"
            className="flex items-center gap-2 font-semibold"
          >
            <FolderTree className="h-4 w-4" />
            Google Drive
          </h2>
          <span className="rounded-pill bg-surface px-2.5 py-1 text-xs text-muted">
            {ui(connected ? "เชื่อมต่อแล้ว" : "ยังไม่เชื่อมต่อ")}
          </span>
        </div>
        {connected ? (
          <div className="space-y-2">
            <p className="break-all text-sm">{b?.googleEmail ?? "—"}</p>
            <StatusRow
              ok={structureReady}
              label={ui(
                structureReady
                  ? "พื้นที่เก็บเอกสารพร้อมแล้ว"
                  : "สร้างพื้นที่เก็บเอกสารเพื่อเริ่มอัปโหลด"
              )}
            />
          </div>
        ) : (
          <p className="text-sm text-muted">
            {ui("ใช้บัญชี Google ของร้านเพื่อเก็บสลิป ใบเสร็จ และชีตสรุป")}
          </p>
        )}
        {structureReady && (
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <a
              href={sheetUrl(b!.masterSheetId)!}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 underline"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {ui("เปิดชีตสรุป")}
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={folderUrl(b!.driveRootFolderId)!}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 underline"
            >
              <FolderTree className="h-4 w-4" />
              {ui("เปิดโฟลเดอร์")}
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
        <GooglePanel
          key={biz.id}
          businessId={biz.id}
          connected={connected}
          structureReady={structureReady}
          months={monthOpts}
          available={available}
        />
        {connected && structureReady && (
          <Link
            href="/bank/evidence"
            className="inline-flex items-center gap-2 text-sm font-medium underline"
          >
            {ui("ตรวจและจับคู่หลักฐาน")}
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
        {b?.googleSyncedAt && (
          <p className="text-xs text-muted">
            {ui("อัปเดตชีตล่าสุด")}:{" "}
            {b.googleSyncedAt.toLocaleString(dateLocale(uiLocale), {
              timeZone: BUSINESS_TIME_ZONE,
            })}
          </p>
        )}
        <InlineHelp title={ui("วิธีเชื่อมต่อและเก็บเอกสาร")}>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              {ui("เชื่อมต่อด้วยบัญชี Google ที่ต้องการใช้เก็บเอกสารของร้าน")}
            </li>
            <li>
              {ui("กดสร้างพื้นที่เก็บเอกสาร ระบบจะเตรียมโฟลเดอร์และชีตสรุปให้")}
            </li>
            <li>{ui("เลือกเดือน ประเภทเอกสาร และไฟล์ แล้วกดอัปโหลด")}</li>
            <li>
              {ui(
                "เปิดตรวจและจับคู่หลักฐาน แล้วเลือกเดือนเดียวกันเพื่อตรวจรายการกับบัญชีธนาคาร"
              )}
            </li>
          </ol>
        </InlineHelp>
      </section>

      {inboxConnection?.enabled ? (
        <section className="rounded-card border border-hairline bg-canvas p-5 text-sm">
          <Link
            href="/documents/settings"
            className="inline-flex min-h-11 items-center underline"
          >
            {ui("inbox.settings")}
          </Link>
          <p className="mt-1 text-xs text-muted">
            {ui("inbox.activationHelp")}
          </p>
        </section>
      ) : (
        <LineConfig
          key={biz.id}
          configured={!!b?.lineChannelSecret}
          storageReady={connected && structureReady}
          webhookUrl="https://dashboard-roan-eta-72.vercel.app/api/line/webhook"
        />
      )}

      <section
        aria-labelledby="document-assistant-title"
        className="space-y-3 rounded-card border border-hairline bg-canvas p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="document-assistant-title"
            className="flex items-center gap-2 font-semibold"
          >
            <Sparkles className="h-4 w-4" />
            {ui("ผู้ช่วยอ่านเอกสาร")}
          </h2>
          <span className="rounded-pill bg-surface px-2.5 py-1 text-xs text-muted">
            {ui(ai.enabled ? "พร้อมใช้งาน" : "ยังไม่เปิดใช้งาน")}
          </span>
        </div>
        <p className="text-sm text-muted">
          {ui(
            ai.enabled
              ? "ช่วยอ่านและแนะนำข้อมูลจากเอกสารให้คุณตรวจสอบ"
              : "ยังเก็บไฟล์และอ่านเอกสารได้ตามปกติ"
          )}
        </p>
        {ai.enabled && (
          <>
            <p className="text-xs text-muted">
              {ui(
                "เมื่อใช้งาน ระบบส่งข้อความจากเอกสารให้ OpenRouter และผู้ให้บริการโมเดลช่วยวิเคราะห์"
              )}
            </p>
            <DocumentAiTest
              key={biz.id}
              businessId={biz.id}
              enabled={ai.enabled}
            />
          </>
        )}
        <InlineHelp title={ui("ข้อมูลที่ใช้วิเคราะห์")}>
          <p>
            {ui(
              "ส่งเฉพาะข้อความ OCR ที่ปิดบังข้อมูลบัญชีและข้อมูลส่วนตัวบางส่วนไปยัง OpenRouter และผู้ให้บริการโมเดล ไม่ส่งรูปต้นฉบับ ผลต้องตรวจยืนยันก่อนลงบัญชี"
            )}
          </p>
        </InlineHelp>
      </section>

      {recent.length > 0 && (
        <InlineHelp title={ui("ไฟล์ล่าสุด {v0} รายการ", { v0: recent.length })}>
          <ul className="divide-y divide-hairline text-xs">
            {recent.map((f) => (
              <li
                key={f.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3"
              >
                <span className="rounded-pill bg-surface px-2 py-1 text-muted">
                  {ui(
                    f.kind === "GRAB_REPORT"
                      ? "สรุป Grab"
                      : f.kind === "SLIP"
                        ? "สลิป"
                        : "บิลซื้อ"
                  )}
                </span>
                <a
                  href={f.webViewLink}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 truncate text-ink underline"
                  title={f.name}
                >
                  {f.name}
                </a>
                {f.fiscalMonthId ? (
                  <Link
                    className="whitespace-nowrap text-ink underline"
                    href={`/bank/evidence?month=${f.fiscalMonthId}`}
                  >
                    {ui("จับคู่")}
                  </Link>
                ) : (
                  <span />
                )}
                <span className="col-span-2 col-start-2 break-words text-muted">
                  {f.createdAt.toLocaleDateString(dateLocale(uiLocale), {
                    timeZone: BUSINESS_TIME_ZONE,
                  })}{" "}
                  · {f.uploadedByName ?? "—"}
                </span>
              </li>
            ))}
          </ul>
        </InlineHelp>
      )}

      {operator && (
        <InlineHelp title={ui("ตั้งค่าสำหรับผู้ดูแลระบบ")}>
          <div className="space-y-5 text-xs">
            <div className="space-y-2">
              <h3 className="font-semibold text-ink">
                {ui("วิธีตั้งค่า Google Cloud (ทำครั้งเดียว)")}
              </h3>
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  {ui("เปิด")} Google Drive API {ui("และ")} Google Sheets API{" "}
                  {ui("ในโปรเจกต์ Google Cloud เดิม (ที่ใช้ทำ login)")}
                </li>
                <li>
                  OAuth consent screen → Data Access:{" "}
                  <code className="break-all">
                    https://www.googleapis.com/auth/drive.file
                  </code>
                </li>
                <li>
                  Authorized redirect URI:{" "}
                  <code className="break-all">
                    https://dashboard-roan-eta-72.vercel.app/api/google/callback
                  </code>
                </li>
              </ol>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-ink">
                {ui("คัดกรองเอกสารด้วย OCR + OpenRouter")}
              </h3>
              <p>
                {ui("โมเดลฟรีที่เลือก")}: <code>{ai.model}</code>
              </p>
              <p>
                {ui(
                  "ตั้งใน Vercel Environment Variables ฝั่ง Production เท่านั้น ห้ามใช้ NEXT_PUBLIC_ และไม่ต้องส่ง key ในแชต"
                )}
              </p>
              <div className="rounded-input bg-surface p-3 font-mono">
                <p>OPENROUTER_API_KEY = {ui("API key ของคุณ")}</p>
                <p>OPENROUTER_BUSINESS_IDS = {biz.id}</p>
              </div>
              <p>
                {ui(
                  "บันทึกแล้ว deploy ใหม่เพื่อเริ่มใช้ หากโควตาหมดหรือไม่มีโมเดลฟรีที่ผ่านเงื่อนไขความเป็นส่วนตัว ระบบจะรอตรวจ ไม่สลับไปรุ่นเสียเงิน"
                )}
              </p>
            </div>
          </div>
        </InlineHelp>
      )}
    </div>
  );
}

function StatusRow({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      {ok ? (
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-success"
          strokeWidth={2}
        />
      ) : (
        <Circle className="h-4 w-4 shrink-0 text-muted-soft" strokeWidth={2} />
      )}
      <span>{label}</span>
    </div>
  );
}
