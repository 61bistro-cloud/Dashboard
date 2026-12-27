"use server";
import { createHash } from "node:crypto";

import { MAX_EVIDENCE_BYTES } from "@/lib/evidence-upload";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireBusiness } from "@/lib/business";
import { ensureStructure, syncMaster, uploadEvidence } from "@/lib/google";
import { buildMasterTabs } from "@/lib/google-sheets-data";
import { inboxEnabled } from "@/lib/inbox-domain";

async function requireOwner() {
  const session = await auth();
  if (!session) throw new Error("unauthorized");
  if (session.user.role !== "OWNER") throw new Error("forbidden");
  return session;
}

/** Turn a googleapis error into a friendly Thai message. */
function gerr(e: unknown): string {
  const any = e as {
    response?: { data?: { error?: { message?: string } } };
    errors?: { message?: string }[];
    message?: string;
  };
  const msg =
    any?.response?.data?.error?.message ||
    any?.errors?.[0]?.message ||
    any?.message ||
    String(e);
  if (/Sheets API has not been used|Sheets API.*disabled/i.test(msg))
    return "ยังไม่ได้เปิด Google Sheets API ใน Google Cloud — เปิดแล้วรอ 1-2 นาที ลองใหม่";
  if (/Drive API has not been used|Drive API.*disabled/i.test(msg))
    return "ยังไม่ได้เปิด Google Drive API ใน Google Cloud — เปิดแล้วรอ 1-2 นาที ลองใหม่";
  if (
    /insufficient.*scope|insufficientPermissions|SCOPE_INSUFFICIENT/i.test(msg)
  )
    return "สิทธิ์ไม่พอ — กด ‘ตัดการเชื่อม’ แล้วเชื่อมใหม่ (กดอนุญาตให้ครบ)";
  if (/invalid_grant|expired or revoked/i.test(msg))
    return "การเชื่อมหมดอายุ — กด ‘ตัดการเชื่อม’ แล้วเชื่อมใหม่";
  return `Google error: ${msg}`;
}

export async function createStructure() {
  try {
    await requireOwner();
    const biz = await requireBusiness();
    await ensureStructure(biz.id);
    revalidatePath("/admin/google");
    return { ok: true as const };
  } catch (e) {
    console.error("[createStructure]", e);
    return { ok: false as const, message: gerr(e) };
  }
}

export async function syncNow() {
  try {
    await requireOwner();
    const biz = await requireBusiness();
    const tabs = await buildMasterTabs(biz.id);
    const url = await syncMaster(biz.id, tabs);
    revalidatePath("/admin/google");
    return { ok: true as const, url, tabs: tabs.length };
  } catch (e) {
    console.error("[syncNow]", e);
    return { ok: false as const, message: gerr(e) };
  }
}

export async function disconnectGoogle() {
  await requireOwner();
  const biz = await requireBusiness();
  await prisma.business.update({
    where: { id: biz.id },
    data: {
      googleRefreshToken: null,
      googleEmail: null,
      driveRootFolderId: null,
      driveSlipFolderId: null,
      driveBillFolderId: null,
      masterSheetId: null,
      googleSyncedAt: null,
    },
  });
  revalidatePath("/admin/google");
  return { ok: true };
}

const uploadSchema = z.object({
  businessId: z.coerce.number().int().positive(),
  uploadId: z.uuid(),
  kind: z.enum(["SLIP", "BILL"]),
  fiscalMonthId: z.coerce.number().int().positive(),
  note: z.string().max(200).optional(),
});

export async function uploadEvidenceFile(formData: FormData) {
  try {
    const session = await auth();
    if (!session) return { ok: false, message: "unauthorized" };
    if (session.user.role !== "OWNER" && session.user.role !== "ACCOUNTANT") {
      return { ok: false, message: "forbidden" };
    }
    const biz = await requireBusiness();

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return { ok: false, message: "ไม่มีไฟล์" };
    }
    if (file.size > MAX_EVIDENCE_BYTES) {
      return { ok: false, message: "ไฟล์ใหญ่เกิน 4 MB" };
    }
    if (!file.type.startsWith("image/") && file.type !== "application/pdf")
      return { ok: false, message: "รองรับไฟล์รูปภาพหรือ PDF เท่านั้น" };
    const parsed = uploadSchema.safeParse({
      businessId: formData.get("businessId"),
      uploadId: formData.get("uploadId"),
      kind: formData.get("kind"),
      fiscalMonthId: formData.get("fiscalMonthId") || undefined,
      note: formData.get("note") || undefined,
    });
    if (!parsed.success) {
      return { ok: false, message: "ข้อมูลไม่ถูกต้อง" };
    }
    const { kind, fiscalMonthId, note, businessId, uploadId } = parsed.data;
    if (businessId !== biz.id)
      return {
        ok: false,
        message:
          "ธุรกิจที่เลือกเปลี่ยนไปแล้ว กรุณากลับไปเลือกธุรกิจเดิมก่อนอัปโหลดต่อ",
      };
    const marker = `WEB_UPLOAD:${uploadId}`;
    const existing = await prisma.driveFile.findFirst({
      where: { businessId: biz.id, note: { startsWith: marker } },
      select: { webViewLink: true, kind: true, fiscalMonthId: true },
    });
    if (existing) {
      if (existing.kind !== kind || existing.fiscalMonthId !== fiscalMonthId)
        return {
          ok: false,
          message:
            "ไฟล์นี้เคยอัปโหลดด้วยเดือนหรือประเภทอื่นแล้ว กรุณาตรวจรายการก่อน",
        };
      return { ok: true, webViewLink: existing.webViewLink };
    }

    // month folder name = "YYYY-MM" (calendar) for tidy grouping
    let monthFolder: string | null = null;
    if (fiscalMonthId) {
      const fm = await prisma.fiscalMonth.findUnique({
        where: { id: fiscalMonthId },
        select: { calendarYear: true, calendarMonth: true },
      });
      if (!fm)
        return {
          ok: false,
          message: "ไม่พบเดือนที่เลือก กรุณารีเฟรชหน้าแล้วเลือกใหม่",
        };
      if (fm) {
        monthFolder = `${fm.calendarYear}-${String(fm.calendarMonth).padStart(2, "0")}`;
      }
    }

    const mimeType =
      file.type && file.type.length ? file.type : "application/octet-stream";
    const buffer = Buffer.from(await file.arrayBuffer());

    const { driveFileId, webViewLink } = await uploadEvidence(
      biz.id,
      kind,
      monthFolder,
      { name: file.name || "evidence", mimeType, buffer }
    );

    await prisma.driveFile.create({
      data: {
        businessId: biz.id,
        kind,
        fiscalMonthId: fiscalMonthId ?? null,
        driveFileId,
        webViewLink,
        name: file.name || "evidence",
        mimeType,
        uploadedByName: session.user.name || session.user.email || null,
        note: `${note ? `${marker} ${note}` : marker}\nDOCUMENT_CONTENT_SHA256:${createHash("sha256").update(buffer).digest("hex")}`,
      },
    });

    revalidatePath("/admin/google");
    return { ok: true, webViewLink };
  } catch (e) {
    console.error("[uploadEvidenceFile]", e);
    return { ok: false, message: (e as Error).message ?? String(e) };
  }
}

// ───── LINE channel config ─────

const lineSchema = z.object({
  channelSecret: z.string().trim().max(200).optional(),
  channelToken: z.string().trim().max(4000).optional(),
});

export async function saveLineConfig(input: z.input<typeof lineSchema>) {
  try {
    await requireOwner();
    const biz = await requireBusiness();
    if (
      inboxEnabled() &&
      (
        await prisma.lineInboxConnection.findUnique({
          where: { businessId: biz.id },
          select: { enabled: true },
        })
      )?.enabled
    )
      return { ok: false as const, message: "inbox.errUseSettings" };
    const data = lineSchema.parse(input);
    await prisma.$transaction(
      async (tx) => {
        const current = await tx.business.findUnique({
          where: { id: biz.id },
          select: { lineChannelSecret: true, lineChannelToken: true },
        });
        const secret = data.channelSecret || current?.lineChannelSecret;
        const token = data.channelToken || current?.lineChannelToken;
        const checks = [
          ...(secret ? [{ lineChannelSecret: secret }] : []),
          ...(token ? [{ lineChannelToken: token }] : []),
        ];
        if (
          checks.length &&
          (await tx.business.findFirst({
            where: { id: { not: biz.id }, OR: checks },
            select: { id: true },
          }))
        )
          throw new Error(
            "LINE นี้เชื่อมกับธุรกิจอื่นแล้ว กรุณาใช้ช่องทางแยกต่อธุรกิจ"
          );
        await tx.business.update({
          where: { id: biz.id },
          data: {
            lineChannelSecret: data.channelSecret || undefined,
            lineChannelToken: data.channelToken || undefined,
          },
        });
      },
      { isolationLevel: "Serializable", timeout: 15000 }
    );
    revalidatePath("/admin/google");
    return { ok: true as const };
  } catch (e) {
    console.error("[saveLineConfig]", e);
    return { ok: false as const, message: (e as Error).message ?? String(e) };
  }
}

export async function disconnectLine() {
  await requireOwner();
  const biz = await requireBusiness();
  if (
    inboxEnabled() &&
    (
      await prisma.lineInboxConnection.findUnique({
        where: { businessId: biz.id },
        select: { enabled: true },
      })
    )?.enabled
  )
    return { ok: false as const, message: "inbox.errUseSettings" };
  await prisma.business.update({
    where: { id: biz.id },
    data: { lineChannelSecret: null, lineChannelToken: null },
  });
  revalidatePath("/admin/google");
  return { ok: true };
}
