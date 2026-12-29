"use server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { auth } from "@/auth";
import { requireBusiness } from "@/lib/business";
import { revenueAction } from "@/lib/revenue-action-server";
import {
  attachmentReferenceSchema,
  assertAttachmentTarget,
  ATTACHMENT_ERRORS,
} from "@/lib/attachment-scope";
import { uploadEvidence } from "@/lib/google";
import { revalidatePath } from "next/cache";
const roles = ["OWNER", "ACCOUNTANT"] as const;
const views = [
  "/bank",
  "/bank/evidence",
  "/cost-setup",
  "/closing",
  "/admin/google",
];
function refresh() {
  for (const path of views) revalidatePath(path);
}
export async function attachFile(formData: FormData) {
  try {
    const session = await auth();
    if (
      !session ||
      !roles.includes(session.user.role as (typeof roles)[number])
    )
      return { ok: false as const, message: "revenue.errAccess" };
    const business = await requireBusiness();
    const file = formData.get("file");
    if (!(file instanceof File) || !file.size)
      return { ok: false as const, message: "ไม่มีไฟล์" };
    if (file.size > 15 * 1024 * 1024)
      return { ok: false as const, message: "ไฟล์ใหญ่เกิน 15MB" };
    if (!file.type.startsWith("image/") && file.type !== "application/pdf")
      return { ok: false as const, message: "workflow.attachmentType" };
    const input = {
      businessId: formData.get("businessId")
        ? Number(formData.get("businessId"))
        : business.id,
      refType: formData.get("refType"),
      refId: String(formData.get("refId") ?? ""),
      fiscalMonthId: formData.get("fiscalMonthId")
        ? Number(formData.get("fiscalMonthId"))
        : null,
    };
    const prepared = await revenueAction(
      attachmentReferenceSchema,
      input,
      [...roles],
      (tx, data) => assertAttachmentTarget(tx, data),
      false,
      ATTACHMENT_ERRORS
    );
    if (!prepared.ok) return prepared;
    const data = attachmentReferenceSchema.parse(input),
      buffer = Buffer.from(await file.arrayBuffer()),
      kind = formData.get("kind") === "BILL" ? "BILL" : "SLIP";
    const original = await uploadEvidence(
      data.businessId,
      kind,
      prepared.value.monthFolder,
      { name: file.name || "file", mimeType: file.type, buffer }
    );
    const saved = await revenueAction(
      attachmentReferenceSchema,
      data,
      [...roles],
      async (tx, current) => {
        await assertAttachmentTarget(tx, current);
        const row = await tx.driveFile.create({
          data: {
            businessId: current.businessId,
            kind,
            refType: current.refType,
            refId: current.refId,
            fiscalMonthId: current.fiscalMonthId,
            driveFileId: original.driveFileId,
            webViewLink: original.webViewLink,
            name: file.name || "file",
            mimeType: file.type,
            uploadedByName: session.user.name || session.user.email || null,
            note: `DOCUMENT_CONTENT_SHA256:${createHash("sha256").update(buffer).digest("hex")}`,
          },
        });
        return { id: row.id, webViewLink: original.webViewLink };
      },
      true,
      ATTACHMENT_ERRORS
    );
    if (!saved.ok) return saved;
    refresh();
    return { ok: true as const, ...saved.value };
  } catch {
    return { ok: false as const, message: "workflow.attachmentUpload" };
  }
}
const candidatesSchema = z
  .object({
    businessId: z.number().int().positive(),
    fiscalMonthId: z.number().int().positive().optional(),
    query: z.string().trim().max(120).default(""),
    page: z.number().int().min(1).max(2000).default(1),
  })
  .strict();
export async function listAttachmentCandidates(
  input: z.input<typeof candidatesSchema>
) {
  return revenueAction(
    candidatesSchema,
    input,
    [...roles],
    async (tx, data) => {
      const rows = await tx.driveFile.findMany({
        where: {
          businessId: data.businessId,
          kind: { in: ["SLIP", "BILL"] },
          ...(data.fiscalMonthId ? { fiscalMonthId: data.fiscalMonthId } : {}),
          ...(data.query
            ? {
                name: {
                  contains: data.query.normalize("NFKC"),
                  mode: "insensitive" as const,
                },
              }
            : {}),
        },
        select: { id: true, name: true, webViewLink: true, kind: true },
        distinct: ["driveFileId"],
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (data.page - 1) * 25,
        take: 26,
      });
      return {
        files: rows.slice(0, 25).map((row) => ({
          id: row.id,
          name: row.name,
          webViewLink: row.webViewLink,
          kind: row.kind,
        })),
        hasMore: rows.length > 25,
      };
    },
    false
  );
}
const linkSchema = attachmentReferenceSchema.extend({
  sourceFileId: z.number().int().positive(),
});
export async function attachExistingEvidence(
  input: z.input<typeof linkSchema>
) {
  const result = await revenueAction(
    linkSchema,
    input,
    [...roles],
    async (tx, data) => {
      await assertAttachmentTarget(tx, data);
      const original = await tx.driveFile.findFirst({
        where: {
          businessId: data.businessId,
          id: data.sourceFileId,
          kind: { in: ["SLIP", "BILL"] },
        },
      });
      if (!original) throw Error("workflow.attachmentScope");
      const same = await tx.driveFile.findFirst({
        where: {
          businessId: data.businessId,
          driveFileId: original.driveFileId,
          refType: data.refType,
          refId: data.refId,
          fiscalMonthId: data.fiscalMonthId,
        },
        select: { id: true, webViewLink: true },
      });
      if (same) return { id: same.id, webViewLink: same.webViewLink };
      const saved = await tx.driveFile.create({
        data: {
          businessId: data.businessId,
          kind: original.kind,
          refType: data.refType,
          refId: data.refId,
          fiscalMonthId: data.fiscalMonthId,
          driveFileId: original.driveFileId,
          webViewLink: original.webViewLink,
          name: original.name,
          mimeType: original.mimeType,
          uploadedByName: original.uploadedByName,
          note:
            (original.note ?? "") +
            `\nATTACHMENT_SOURCE_FILE_ID:${original.id}`,
        },
      });
      return { id: saved.id, webViewLink: saved.webViewLink };
    },
    true,
    ATTACHMENT_ERRORS
  );
  if (result.ok) refresh();
  return result;
}
export async function removeAttachment(id: number) {
  const business = await requireBusiness();
  const result = await revenueAction(
    z.object({
      businessId: z.number().int().positive(),
      id: z.number().int().positive(),
    }),
    { businessId: business.id, id },
    [...roles],
    async (tx, data) => {
      await tx.driveFile.deleteMany({
        where: {
          businessId: data.businessId,
          id: data.id,
          kind: { in: ["SLIP", "BILL"] },
        },
      });
    },
    true
  );
  if (result.ok) refresh();
  return result.ok ? { ok: true as const } : result;
}
