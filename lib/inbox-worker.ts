import "server-only";
import { randomUUID } from "node:crypto";
import type { DocumentInbox, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { inboxLineUser } from "@/lib/inbox-access";
import { inboxDigest, openInbox } from "@/lib/inbox-crypto";
import { inboxEnabled, inboxError, retryDate } from "@/lib/inbox-domain";
import { classifyInboxFile, inspectInboxFile } from "@/lib/inbox-files";
import {
  getInboxLineFile,
  inboxPush,
  inboxReply,
} from "@/lib/inbox-line-client";
import { inboxScannerReady, scanInboxFile } from "@/lib/inbox-scanner";
import { isSystemAdmin } from "@/lib/system-admin-policy";
const LEASE_MS = 240000;
type Job = DocumentInbox;
async function permission(job: Job) {
  const connection = await prisma.lineInboxConnection.findFirst({
    where: {
      businessId: job.businessId,
      ...(job.origin === "WEB" ? { webEnabled: true } : { enabled: true }),
      business: { active: true },
    },
  });
  if (!connection) return null;
  if (job.origin === "WEB") {
    if (!job.createdById) return null;
    const actor = await prisma.user.findUnique({
      where: { id: job.createdById },
      select: { id: true, email: true, role: true },
    });
    const member =
      actor &&
      (await prisma.userBusiness.findUnique({
        where: {
          userId_businessId: { userId: actor.id, businessId: job.businessId },
        },
      }));
    return actor && (member || isSystemAdmin(actor))
      ? { connection, recipient: null, notify: false }
      : null;
  }
  if (!job.userGrantId || !job.sourceGrantId) return null;
  const user = await inboxLineUser(
    prisma as unknown as Prisma.TransactionClient,
    job.businessId,
    job.userGrantId
  );
  const source = await prisma.lineInboxGrant.findFirst({
    where: {
      businessId: job.businessId,
      id: job.sourceGrantId,
      approved: true,
      revokedAt: null,
    },
  });
  if (
    !user ||
    !source ||
    (source.type === "USER" && source.id !== user.grant.id)
  )
    return null;
  return {
    connection,
    recipient: source.sourceId,
    notify: source.notifications && user.grant.notifications,
  };
}
async function update(
  job: Job,
  data: Prisma.DocumentInboxUpdateManyMutationInput
) {
  await prisma.$transaction(
    async (tx) => {
      const result = await tx.documentInbox.updateMany({
        where: {
          businessId: job.businessId,
          id: job.id,
          leaseToken: job.leaseToken,
        },
        data: { ...data, revision: { increment: 1 } },
      });
      if (!result.count) throw Error("inbox.errLease");
      if (typeof data.status === "string")
        await tx.lineInboxAudit.create({
          data: {
            businessId: job.businessId,
            action: "DOCUMENT_STATUS",
            targetId: job.id,
            code: data.status,
          },
        });
    },
    { isolationLevel: "Serializable", timeout: 15000 }
  );
}
function ackText(job: Job) {
  if (job.kind === "CONTROL")
    return job.errorCode === "inbox.linked"
      ? "✅ เชื่อมบัญชี LINE แล้ว ส่งเอกสารในแชตส่วนตัวได้ หากส่งในกลุ่ม เจ้าของร้านต้องอนุมัติกลุ่มก่อน"
      : "ส่งสลิป ใบเสร็จ Statement PDF หรือรายงาน POS เข้าคิวเอกสารได้ รายการจะรอตรวจสอบก่อนลงบัญชี";
  return "✅ รับเอกสารเข้าคิวแล้ว กำลังตรวจสอบไฟล์ ติดตามสถานะได้ในกล่องเอกสาร ยอดบัญชียังไม่เปลี่ยน";
}
async function acknowledge(job: Job) {
  if (job.ackState === "SENDING") {
    await update(job, {
      ackState: "UNKNOWN",
      replyTokenCipher: null,
      replyExpiresAt: null,
    });
    return;
  }
  if (!["PENDING", "RETRY"].includes(job.ackState)) return;
  if (
    job.ackState === "RETRY" &&
    job.ackFirstAttemptAt &&
    Date.now() - job.ackFirstAttemptAt.getTime() > 23 * 3600000
  ) {
    await update(job, {
      ackState: "UNKNOWN",
      replyTokenCipher: null,
      replyExpiresAt: null,
    });
    return;
  }
  const allow = await permission(job);
  if (!allow) return;
  await update(job, {
    ackState: "SENDING",
    ackFirstAttemptAt: job.ackFirstAttemptAt || new Date(),
  });
  const token = openInbox(
    job.businessId,
    "token",
    allow.connection.tokenCipher!
  );
  try {
    let result: "sent" | "expired" | "uncertain" = "expired";
    if (
      job.replyTokenCipher &&
      job.replyExpiresAt &&
      job.replyExpiresAt.getTime() > Date.now()
    )
      result = await inboxReply(
        token,
        openInbox(job.businessId, "reply", job.replyTokenCipher),
        ackText(job)
      );
    if (result === "expired" && allow.notify && allow.recipient) {
      await inboxPush(token, allow.recipient, ackText(job), job.id);
      result = "sent";
    }
    await update(job, {
      ackState:
        result === "sent"
          ? "SENT"
          : result === "uncertain"
            ? "UNKNOWN"
            : "SKIPPED",
      replyTokenCipher: null,
      replyExpiresAt: null,
      notificationError: null,
    });
  } catch (error) {
    await update(job, {
      ackState: job.ackAttempts >= 4 ? "FAILED" : "RETRY",
      ackAttempts: { increment: 1 },
      notificationAttempts: { increment: 1 },
      notificationError: inboxError(error),
      replyTokenCipher: null,
      replyExpiresAt: null,
      nextAttemptAt: retryDate(job.ackAttempts + 1),
    });
  }
}
async function notifyResult(job: Job) {
  if (
    !["PENDING", "RETRY", "SENDING"].includes(job.resultState) ||
    !["PENDING_REVIEW", "DUPLICATE", "UNSUPPORTED", "FAILED"].includes(
      job.status
    )
  )
    return;
  const allow = await permission(job);
  if (!allow?.notify || !allow.recipient) {
    await update(job, { resultState: "SKIPPED" });
    return;
  }
  if (
    ["SENDING", "RETRY"].includes(job.resultState) &&
    job.resultFirstAttemptAt &&
    Date.now() - job.resultFirstAttemptAt.getTime() > 23 * 3600000
  ) {
    await update(job, { resultState: "UNKNOWN" });
    return;
  }
  await update(job, {
    resultState: "SENDING",
    resultFirstAttemptAt: job.resultFirstAttemptAt || new Date(),
  });
  const label =
    job.status === "PENDING_REVIEW"
      ? "✅ เอกสารผ่านการตรวจความปลอดภัยแล้ว รอตรวจรายละเอียดก่อนนำเข้าบัญชี"
      : job.status === "DUPLICATE"
        ? "ℹ️ พบเอกสารซ้ำ ใช้ต้นฉบับเดิม ยอดบัญชีไม่เปลี่ยน"
        : "⚠️ เอกสารยังประมวลผลไม่สำเร็จ กรุณาเปิดกล่องเอกสารเพื่อตรวจสอบ";
  const url = `https://dashboard-roan-eta-72.vercel.app/documents?business=${job.businessId}&document=${job.id}`;
  try {
    await inboxPush(
      openInbox(job.businessId, "token", allow.connection.tokenCipher!),
      allow.recipient,
      `${label}\n${url}`,
      job.resultRetryKey
    );
    await update(job, { resultState: "SENT", notificationError: null });
  } catch (error) {
    await update(job, {
      resultState: job.resultAttempts >= 4 ? "FAILED" : "RETRY",
      resultAttempts: { increment: 1 },
      notificationAttempts: { increment: 1 },
      notificationError: inboxError(error),
      nextAttemptAt: retryDate(job.resultAttempts + 1),
    });
  }
}
async function duplicate(job: Job, hash: string) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${job.businessId} FOR UPDATE`;
      const prior = await tx.documentInbox.findFirst({
        where: {
          businessId: job.businessId,
          id: { not: job.id },
          canonicalHash: hash,
          status: { notIn: ["FAILED", "UNSUPPORTED", "DENIED"] },
        },
        orderBy: { createdAt: "asc" },
      });
      if (!prior) {
        const claimed = await tx.documentInbox.updateMany({
          where: {
            businessId: job.businessId,
            id: job.id,
            leaseToken: job.leaseToken,
          },
          data: { contentHash: hash, canonicalHash: hash },
        });
        if (!claimed.count) throw Error("inbox.errLease");
        return false;
      }
      if (!prior.quarantineFileId) throw Error("inbox.errBusy");
      const result = await tx.documentInbox.updateMany({
        where: {
          businessId: job.businessId,
          id: job.id,
          leaseToken: job.leaseToken,
        },
        data: {
          duplicateOfId: prior.id,
          canonicalHash: null,
          contentHash: hash,
          status: "DUPLICATE",
          completedAt: new Date(),
          resultState: "PENDING",
          revision: { increment: 1 },
        },
      });
      if (!result.count) throw Error("inbox.errLease");
      return true;
    },
    { isolationLevel: "Serializable", timeout: 15000 }
  );
}
async function processFile(job: Job) {
  if (
    !["QUEUED", "DOWNLOADING", "QUARANTINED", "PROCESSING"].includes(job.status)
  )
    return;
  const allow = await permission(job);
  if (!allow) throw Error("inbox.errSource");
  const { readInboxOriginal, storeInboxOriginal } =
    await import("@/lib/google");
  let bytes: Buffer, mime: string, hash: string;
  let stored = job.quarantineFileId;
  if (!stored && job.reservedFileId && job.contentHash) {
    try {
      const recovered = await readInboxOriginal(
        job.businessId,
        job.id,
        job.reservedFileId
      );
      if (
        inboxDigest(recovered) !== job.contentHash ||
        inspectInboxFile(recovered) !== job.mimeType
      )
        throw Error("inbox.errFileChanged");
      stored = job.reservedFileId;
      await update(job, { quarantineFileId: stored, status: "QUARANTINED" });
    } catch (error) {
      const e = error as { code?: number; response?: { status?: number } };
      if (e.code !== 404 && e.response?.status !== 404) throw error;
    }
  }
  if (!stored) {
    if (job.origin !== "LINE" || !job.messageId)
      throw Error("inbox.errMissingFile");
    await update(job, {
      status: "DOWNLOADING",
      downloadAttempts: { increment: 1 },
    });
    bytes = await getInboxLineFile(
      job.messageId,
      openInbox(job.businessId, "token", allow.connection.tokenCipher!)
    );
    mime = inspectInboxFile(bytes);
    hash = inboxDigest(bytes);
    if (job.contentHash && job.contentHash !== hash)
      throw Error("inbox.errFileChanged");
    if (await duplicate(job, hash)) return;
    await update(job, {
      contentHash: hash,
      contentBytes: bytes.length,
      mimeType: mime,
    });
    if (!(await permission(job))) throw Error("inbox.errSource");
    const fileId = await storeInboxOriginal(
      job.businessId,
      job.id,
      { name: job.fileName, mimeType: mime, buffer: bytes },
      job.leaseToken!
    );
    await update(job, {
      quarantineFileId: fileId,
      contentHash: hash,
      contentBytes: bytes.length,
      mimeType: mime,
      status: "QUARANTINED",
    });
    await prisma.lineInboxConnection.update({
      where: { businessId: job.businessId },
      data: { lastStoredAt: new Date() },
    });
  } else {
    bytes = await readInboxOriginal(job.businessId, job.id, stored);
    hash = inboxDigest(bytes);
    mime = inspectInboxFile(bytes);
    if (hash !== job.contentHash || mime !== job.mimeType)
      throw Error("inbox.errFileChanged");
    if (await duplicate(job, hash)) return;
  }
  if (!(await permission(job))) throw Error("inbox.errSource");
  await update(job, { status: "QUARANTINED" });
  const scan = await scanInboxFile(bytes);
  if (scan.state === "UNAVAILABLE") {
    await update(job, {
      status: "QUARANTINED",
      scanState: "UNAVAILABLE",
      errorCode: "inbox.errScanner",
      nextAttemptAt: new Date(Date.now() + 3600000),
    });
    return;
  }
  await update(job, {
    scanState: scan.state,
    scanVersion: scan.version,
    scannedAt: new Date(),
    scanAttempts: { increment: 1 },
  });
  if (scan.state === "INFECTED") throw Error("inbox.errInfected");
  await update(job, { status: "PROCESSING" });
  let classified = { kind: "UNKNOWN", code: null as string | null };
  try {
    classified = await classifyInboxFile(bytes, mime);
  } catch {
    classified.code = "inbox.errReview";
  }
  if (!(await permission(job))) throw Error("inbox.errSource");
  await update(job, {
    status: "PENDING_REVIEW",
    kind: classified.kind,
    errorCode: classified.code,
    completedAt: new Date(),
    resultState: "PENDING",
  });
}
/** Atomic lease; stale workers can neither finish nor release a newer worker's job. */
export async function processInboxDocument(businessId: number, id: string) {
  if (!inboxEnabled()) return false;
  const now = new Date();
  const row = await prisma.documentInbox.findFirst({
    where: {
      businessId,
      id,
      connection: { business: { active: true } },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
  });
  if (!row || row.nextAttemptAt > now) return false;
  const leaseToken = randomUUID();
  const claimed = await prisma.documentInbox.updateMany({
    where: {
      businessId,
      id,
      revision: row.revision,
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    data: {
      leaseToken,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
      revision: { increment: 1 },
      attempts: { increment: 1 },
    },
  });
  if (!claimed.count) return false;
  const job = { ...row, leaseToken };
  try {
    if (!(await permission(job))) throw Error("inbox.errSource");
    if (job.status === "UPLOADING") throw Error("inbox.errMissingFile");
    await acknowledge(job);
    if (job.kind !== "CONTROL") await processFile(job);
    const current = await prisma.documentInbox.findFirst({
      where: { businessId, id, leaseToken },
    });
    if (current && current.nextAttemptAt.getTime() <= Date.now())
      await notifyResult(current);
  } catch (error) {
    const code = inboxError(error);
    if (code === "inbox.errLease") return false;
    const terminal =
      [
        "inbox.errExpiredFile",
        "inbox.errUnsupported",
        "inbox.errFile",
        "inbox.errFileSize",
        "inbox.errFileChanged",
        "inbox.errMissingFile",
        "inbox.errInfected",
        "inbox.errSource",
      ].includes(code) || row.attempts >= 4;
    const current = await prisma.documentInbox.findFirst({
      where: { businessId, id, leaseToken },
    });
    if (!current) return false;
    if (code === "inbox.errBusy") {
      await update(job, {
        status: current.quarantineFileId ? "QUARANTINED" : "QUEUED",
        errorCode: code,
        attempts: row.attempts,
        nextAttemptAt: retryDate(1),
      });
      return true;
    }
    if (code === "inbox.errSource") {
      const connection = await prisma.lineInboxConnection.findFirst({
        where: { businessId, business: { active: true } },
      });
      if (
        connection &&
        (job.origin === "LINE" ? !connection.enabled : !connection.webEnabled)
      ) {
        await update(job, {
          status: current.quarantineFileId ? "QUARANTINED" : "QUEUED",
          errorCode: "inbox.errPaused",
          attempts: row.attempts,
          nextAttemptAt: new Date(Date.now() + 30000),
        });
        return true;
      }
    }
    await update(job, {
      status:
        code === "inbox.errSource"
          ? "DENIED"
          : terminal
            ? ["inbox.errUnsupported", "inbox.errFileSize"].includes(code)
              ? "UNSUPPORTED"
              : "FAILED"
            : current.quarantineFileId
              ? "QUARANTINED"
              : "QUEUED",
      errorCode: code,
      ...(code === "inbox.errInfected" ? { scanState: "INFECTED" } : {}),
      nextAttemptAt: retryDate(row.attempts + 1),
      completedAt: terminal ? new Date() : null,
      ...(terminal ? { canonicalHash: null } : {}),
      resultState:
        code === "inbox.errSource" ? "SKIPPED" : terminal ? "PENDING" : "NONE",
      ...(code === "inbox.errSource"
        ? { ackState: "SKIPPED", replyTokenCipher: null }
        : {}),
    });
  } finally {
    await prisma.documentInbox.updateMany({
      where: { businessId, id, leaseToken },
      data: { leaseToken: null, leaseUntil: null, revision: { increment: 1 } },
    });
  }
  return true;
}
export async function processInboxQueue(businessId?: number, limit = 3) {
  if (!inboxEnabled()) return 0;
  await prisma.documentInbox.updateMany({
    where: {
      ...(businessId ? { businessId } : {}),
      replyTokenCipher: { not: null },
      replyExpiresAt: { lt: new Date() },
    },
    data: { replyTokenCipher: null, replyExpiresAt: null },
  });
  const started = Date.now(),
    seen: string[] = [];
  let count = 0;
  while (count < Math.min(limit, 5) && Date.now() - started < 170000) {
    const now = new Date();
    const row = await prisma.documentInbox.findFirst({
      where: {
        ...(businessId ? { businessId } : {}),
        id: { notIn: seen },
        connection: { business: { active: true } },
        nextAttemptAt: { lte: now },
        AND: [
          {
            OR: [
              { origin: "LINE", connection: { enabled: true } },
              { origin: "WEB", connection: { webEnabled: true } },
            ],
          },
          { OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
          {
            OR: [
              {
                status: "UPLOADING",
                updatedAt: { lt: new Date(now.getTime() - 600000) },
              },
              {
                status: {
                  in: [
                    "QUEUED",
                    "DOWNLOADING",
                    "PROCESSING",
                    ...(inboxScannerReady() ? ["QUARANTINED"] : []),
                  ],
                },
              },
              { status: "QUARANTINED", scanState: "PENDING" },
              { ackState: { in: ["PENDING", "RETRY", "SENDING"] } },
              { resultState: { in: ["PENDING", "RETRY", "SENDING"] } },
            ],
          },
        ],
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, businessId: true },
    });
    if (!row) break;
    seen.push(row.id);
    await processInboxDocument(row.businessId, row.id);
    count++;
  }
  return count;
}
