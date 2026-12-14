"use server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { inboxActor, inboxWrite } from "@/lib/inbox-access";
import {
  inboxDigest,
  inboxEncryptionReady,
  inboxLinkCode,
  openInbox,
  sealInbox,
} from "@/lib/inbox-crypto";
import {
  INBOX_KINDS,
  inboxError,
  MAX_WEB_DOCUMENT_BYTES,
  safeInboxName,
} from "@/lib/inbox-domain";
import { inspectInboxFile } from "@/lib/inbox-files";
import { getInboxBot, getInboxGroupName } from "@/lib/inbox-line-client";
import type { Prisma } from "@prisma/client";
const scope = z.object({ businessId: z.number().int().positive() });
const record = scope.extend({
  id: z.uuid(),
  revision: z.number().int().positive(),
});
const config = scope.extend({
  revision: z.number().int().min(0),
  secret: z.string().trim().max(200).default(""),
  token: z.string().trim().max(4000).default(""),
  enabled: z.boolean(),
});
async function result<T>(operation: () => Promise<T>) {
  try {
    const value = await operation();
    revalidatePath("/documents");
    revalidatePath("/documents/settings");
    revalidatePath("/documents/link");
    revalidatePath("/admin/google");
    return { ok: true as const, value };
  } catch (error) {
    const e = error as { code?: string };
    return {
      ok: false as const,
      message:
        error instanceof z.ZodError
          ? "inbox.errInput"
          : ["P2034", "P2002"].includes(e.code || "")
            ? "inbox.errStale"
            : inboxError(error),
    };
  }
}
function defer(businessId: number) {
  after(async () => {
    try {
      const { processInboxQueue } = await import("@/lib/inbox-worker");
      await processInboxQueue(businessId);
    } catch {
      /* durable jobs remain retryable */
    }
  });
}
async function audit(
  tx: Prisma.TransactionClient,
  businessId: number,
  actorId: string,
  action: string,
  targetId?: string,
  code?: string
) {
  await tx.lineInboxAudit.create({
    data: { businessId, actorId, action, targetId, code },
  });
}
export async function saveInboxConnection(input: z.input<typeof config>) {
  return result(async () => {
    const d = config.parse(input);
    await inboxActor(d.businessId, ["OWNER"]);
    if (!inboxEncryptionReady()) throw Error("inbox.errEncryption");
    const current = await prisma.lineInboxConnection.findUnique({
      where: { businessId: d.businessId },
    });
    const legacy = await prisma.business.findUnique({
      where: { id: d.businessId },
      select: { lineChannelSecret: true, lineChannelToken: true },
    });
    const secret =
      d.secret ||
      (current?.secretCipher
        ? openInbox(d.businessId, "secret", current.secretCipher)
        : legacy?.lineChannelSecret);
    const token =
      d.token ||
      (current?.tokenCipher
        ? openInbox(d.businessId, "token", current.tokenCipher)
        : legacy?.lineChannelToken);
    if (!secret || !token || !/^[a-f\d]{32}$/i.test(secret))
      throw Error("inbox.errCredentials");
    const bot = await getInboxBot(token);
    return inboxWrite(d.businessId, ["OWNER"], async (tx, actor) => {
      const existing = await tx.lineInboxConnection.findUnique({
        where: { businessId: d.businessId },
      });
      if ((existing?.revision || 0) !== d.revision)
        throw Error("inbox.errStale");
      if (
        (await tx.business.findFirst({
          where: {
            id: { not: d.businessId },
            OR: [{ lineChannelSecret: secret }, { lineChannelToken: token }],
          },
          select: { id: true },
        })) ||
        (await tx.lineInboxConnection.findFirst({
          where: {
            businessId: { not: d.businessId },
            OR: [
              { secretDigest: inboxDigest(secret) },
              { botUserId: bot.userId },
            ],
          },
          select: { businessId: true },
        }))
      )
        throw Error("inbox.errChannelUsed");
      const value = {
        secretCipher: sealInbox(d.businessId, "secret", secret),
        tokenCipher: sealInbox(d.businessId, "token", token),
        secretDigest: inboxDigest(secret),
        botUserId: bot.userId,
        botBasicId: bot.basicId,
        botName: bot.name,
        enabled: d.enabled,
        tokenCheckedAt: new Date(),
        lastErrorCode: null,
        ...(existing?.secretDigest !== inboxDigest(secret) ||
        existing.botUserId !== bot.userId
          ? { verifiedWebhookAt: null }
          : {}),
      };
      if (existing)
        await tx.lineInboxConnection.update({
          where: { businessId: d.businessId },
          data: { ...value, revision: { increment: 1 } },
        });
      else
        await tx.lineInboxConnection.create({
          data: { businessId: d.businessId, ...value },
        });
      // Explicit owner activation replaces plaintext legacy credentials for this shop only.
      // Global legacy URL dispatches this bot to the durable handler; other shops retain their existing path.
      if (d.enabled)
        await tx.business.update({
          where: { id: d.businessId },
          data: { lineChannelSecret: null, lineChannelToken: null },
        });
      if (d.enabled)
        await tx.documentInbox.updateMany({
          where: { businessId: d.businessId, errorCode: "inbox.errPaused" },
          data: { errorCode: null, nextAttemptAt: new Date() },
        });
      await audit(
        tx,
        d.businessId,
        actor.id,
        d.enabled ? "CONNECTION_ENABLED" : "CONNECTION_SAVED",
        String(d.businessId)
      );
      return { botName: bot.name };
    });
  });
}
export async function testInboxConnection(input: z.input<typeof scope>) {
  return result(async () => {
    const d = scope.parse(input);
    await inboxActor(d.businessId, ["OWNER"]);
    const connection = await prisma.lineInboxConnection.findUnique({
      where: { businessId: d.businessId },
    });
    if (!connection?.tokenCipher) throw Error("inbox.errCredentials");
    const bot = await getInboxBot(
      openInbox(d.businessId, "token", connection.tokenCipher)
    );
    if (bot.userId !== connection.botUserId) throw Error("inbox.errLineToken");
    await inboxWrite(d.businessId, ["OWNER"], async (tx, actor) => {
      const current = await tx.lineInboxConnection.findUnique({
        where: { businessId: d.businessId },
      });
      if (current?.revision !== connection.revision)
        throw Error("inbox.errStale");
      await tx.lineInboxConnection.update({
        where: { businessId: d.businessId },
        data: { tokenCheckedAt: new Date() },
      });
      await audit(
        tx,
        d.businessId,
        actor.id,
        "CONNECTION_TESTED",
        String(d.businessId)
      );
    });
    return {
      botName: bot.name,
      verifiedWebhookAt: connection.verifiedWebhookAt?.toISOString() || null,
    };
  });
}
export async function pauseInboxConnection(input: {
  businessId: number;
  revision: number;
}) {
  return result(async () => {
    const d = scope
      .extend({ revision: z.number().int().positive() })
      .parse(input);
    await inboxWrite(d.businessId, ["OWNER"], async (tx, actor) => {
      const changed = await tx.lineInboxConnection.updateMany({
        where: { businessId: d.businessId, revision: d.revision },
        data: { enabled: false, revision: { increment: 1 } },
      });
      if (!changed.count) throw Error("inbox.errStale");
      await audit(
        tx,
        d.businessId,
        actor.id,
        "CONNECTION_PAUSED",
        String(d.businessId)
      );
    });
  });
}
export async function refreshInboxGroup(input: z.input<typeof record>) {
  return result(async () => {
    const d = record.parse(input);
    await inboxActor(d.businessId, ["OWNER"]);
    const grant = await prisma.lineInboxGrant.findFirst({
      where: {
        businessId: d.businessId,
        id: d.id,
        type: "GROUP",
        revision: d.revision,
      },
    });
    const connection = await prisma.lineInboxConnection.findUnique({
      where: { businessId: d.businessId },
    });
    if (!grant || !connection?.tokenCipher) throw Error("inbox.errSource");
    const label = await getInboxGroupName(
      openInbox(d.businessId, "token", connection.tokenCipher),
      grant.sourceId
    );
    await inboxWrite(d.businessId, ["OWNER"], async (tx, actor) => {
      const changed = await tx.lineInboxGrant.updateMany({
        where: { businessId: d.businessId, id: d.id, revision: d.revision },
        data: { label, revision: { increment: 1 } },
      });
      if (!changed.count) throw Error("inbox.errStale");
      await audit(tx, d.businessId, actor.id, "GROUP_IDENTIFIED", d.id);
    });
  });
}
export async function createInboxLink(input: z.input<typeof scope>) {
  return result(async () => {
    const d = scope.parse(input);
    return inboxWrite(
      d.businessId,
      ["OWNER", "ACCOUNTANT", "STAFF"],
      async (tx, actor) => {
        const connection = await tx.lineInboxConnection.findFirst({
          where: { businessId: d.businessId, enabled: true },
        });
        if (
          !connection ||
          !(await tx.userBusiness.findUnique({
            where: {
              userId_businessId: { userId: actor.id, businessId: d.businessId },
            },
          }))
        )
          throw Error("inbox.errAccess");
        if (
          (await tx.lineInboxChallenge.count({
            where: {
              businessId: d.businessId,
              webUserId: actor.id,
              createdAt: { gte: new Date(Date.now() - 3600000) },
            },
          })) >= 5
        )
          throw Error("inbox.errRate");
        const code = inboxLinkCode(),
          expiresAt = new Date(Date.now() + 600000);
        await tx.lineInboxChallenge.create({
          data: {
            businessId: d.businessId,
            webUserId: actor.id,
            digest: code.digest,
            expiresAt,
          },
        });
        await audit(tx, d.businessId, actor.id, "LINK_CODE_ISSUED", actor.id);
        return {
          code: code.code,
          expiresAt: expiresAt.toISOString(),
          botBasicId: connection.botBasicId,
        };
      }
    );
  });
}
export async function setInboxGrant(
  input: z.input<typeof record> & { approved: boolean; notifications: boolean }
) {
  return result(async () => {
    const d = record
      .extend({ approved: z.boolean(), notifications: z.boolean() })
      .parse(input);
    return inboxWrite(d.businessId, ["OWNER"], async (tx, actor) => {
      const grant = await tx.lineInboxGrant.findFirst({
        where: { businessId: d.businessId, id: d.id },
      });
      if (!grant || grant.revision !== d.revision)
        throw Error("inbox.errStale");
      if (
        grant.type === "USER" &&
        (!grant.webUserId ||
          !(await tx.userBusiness.findUnique({
            where: {
              userId_businessId: {
                userId: grant.webUserId,
                businessId: d.businessId,
              },
            },
          })))
      )
        throw Error("inbox.errSource");
      await tx.lineInboxGrant.update({
        where: { businessId_id: { businessId: d.businessId, id: d.id } },
        data: {
          approved: d.approved,
          notifications: d.approved && d.notifications,
          revokedAt: d.approved ? null : new Date(),
          approvedById: actor.id,
          revision: { increment: 1 },
        },
      });
      await audit(
        tx,
        d.businessId,
        actor.id,
        d.approved ? "GRANT_APPROVED" : "GRANT_REVOKED",
        d.id
      );
    });
  });
}
export async function retryInboxDocument(input: z.input<typeof record>) {
  return result(async () => {
    const d = record.parse(input);
    await inboxWrite(
      d.businessId,
      ["OWNER", "ACCOUNTANT"],
      async (tx, actor) => {
        const job = await tx.documentInbox.findFirst({
          where: { businessId: d.businessId, id: d.id },
        });
        if (
          !job ||
          job.revision !== d.revision ||
          (job.leaseUntil && job.leaseUntil.getTime() > Date.now())
        )
          throw Error("inbox.errStale");
        if (
          !["FAILED", "QUARANTINED"].includes(job.status) ||
          job.scanState === "INFECTED" ||
          [
            "inbox.errExpiredFile",
            "inbox.errUnsupported",
            "inbox.errFileSize",
            "inbox.errFile",
            "inbox.errFileChanged",
            "inbox.errMissingFile",
          ].includes(job.errorCode || "") ||
          (job.origin === "WEB" && !job.quarantineFileId && !job.reservedFileId)
        )
          throw Error("inbox.errRetry");
        await tx.documentInbox.update({
          where: { businessId_id: { businessId: d.businessId, id: d.id } },
          data: {
            status: job.quarantineFileId ? "QUARANTINED" : "QUEUED",
            attempts: 0,
            nextAttemptAt: new Date(),
            errorCode: null,
            completedAt: null,
            leaseToken: null,
            leaseUntil: null,
            revision: { increment: 1 },
          },
        });
        await audit(tx, d.businessId, actor.id, "DOCUMENT_RETRIED", d.id);
      }
    );
    defer(d.businessId);
  });
}
export async function classifyInboxDocument(
  input: z.input<typeof record> & { kind: string }
) {
  return result(async () => {
    const d = record
      .extend({ kind: z.enum(INBOX_KINDS).refine((k) => k !== "CONTROL") })
      .parse(input);
    await inboxWrite(
      d.businessId,
      ["OWNER", "ACCOUNTANT"],
      async (tx, actor) => {
        const saved = await tx.documentInbox.updateMany({
          where: {
            businessId: d.businessId,
            id: d.id,
            revision: d.revision,
            status: "PENDING_REVIEW",
            scanState: "CLEAN",
            leaseToken: null,
          },
          data: { kind: d.kind, revision: { increment: 1 } },
        });
        if (!saved.count) throw Error("inbox.errStale");
        await audit(
          tx,
          d.businessId,
          actor.id,
          "DOCUMENT_CLASSIFIED",
          d.id,
          d.kind
        );
      }
    );
  });
}
export async function runInboxQueue(input: z.input<typeof scope>) {
  return result(async () => {
    const d = scope.parse(input);
    await inboxActor(d.businessId, ["OWNER", "ACCOUNTANT"]);
    const { processInboxQueue } = await import("@/lib/inbox-worker");
    return { processed: await processInboxQueue(d.businessId, 2) };
  });
}
export async function uploadInboxDocument(form: FormData) {
  return result(async () => {
    const d = scope.extend({ uploadId: z.uuid() }).parse({
      businessId: Number(form.get("businessId")),
      uploadId: form.get("uploadId"),
    });
    const actor = await inboxActor(d.businessId);
    const file = form.get("file");
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > MAX_WEB_DOCUMENT_BYTES
    )
      throw Error("inbox.errWebFileSize");
    const bytes = Buffer.from(await file.arrayBuffer()),
      mime = inspectInboxFile(bytes),
      hash = inboxDigest(bytes),
      name = safeInboxName(file.name);
    const job = await inboxWrite(
      d.businessId,
      ["OWNER", "ACCOUNTANT", "STAFF"],
      async (tx, currentActor) => {
        const existing = await tx.documentInbox.findUnique({
          where: {
            businessId_eventKey: {
              businessId: d.businessId,
              eventKey: `WEB:${d.uploadId}`,
            },
          },
        });
        if (existing) {
          if (
            existing.createdById !== currentActor.id ||
            existing.contentHash !== hash ||
            existing.fileName !== name
          )
            throw Error("inbox.errStale");
          if (existing.quarantineFileId || existing.status === "DUPLICATE")
            return existing;
          if (existing.leaseUntil && existing.leaseUntil.getTime() > Date.now())
            throw Error("inbox.errBusy");
          return tx.documentInbox.update({
            where: {
              businessId_id: { businessId: d.businessId, id: existing.id },
            },
            data: {
              status: "UPLOADING",
              errorCode: null,
              leaseToken: randomUUID(),
              leaseUntil: new Date(Date.now() + 240000),
              revision: { increment: 1 },
            },
          });
        }
        const connection = await tx.lineInboxConnection.upsert({
          where: { businessId: d.businessId },
          create: { businessId: d.businessId },
          update: {},
        });
        if (!connection.webEnabled) throw Error("inbox.errDisabled");
        const canonical = await tx.documentInbox.findFirst({
          where: {
            businessId: d.businessId,
            canonicalHash: hash,
            status: { notIn: ["FAILED", "UNSUPPORTED", "DENIED"] },
          },
        });
        if (canonical && !canonical.quarantineFileId)
          throw Error("inbox.errBusy");
        if (
          (await tx.documentInbox.count({
            where: {
              businessId: d.businessId,
              origin: "WEB",
              createdById: currentActor.id,
              createdAt: { gte: new Date(Date.now() - 3600000) },
            },
          })) >= 100
        )
          throw Error("inbox.errRate");
        const created = await tx.documentInbox.create({
          data: {
            businessId: d.businessId,
            id: randomUUID(),
            origin: "WEB",
            eventKey: `WEB:${d.uploadId}`,
            status: canonical ? "DUPLICATE" : "UPLOADING",
            canonicalHash: canonical ? null : hash,
            duplicateOfId: canonical?.id || null,
            createdById: currentActor.id,
            fileName: name,
            declaredBytes: file.size,
            contentBytes: file.size,
            contentHash: hash,
            mimeType: mime,
            leaseToken: canonical ? null : randomUUID(),
            leaseUntil: canonical ? null : new Date(Date.now() + 240000),
            completedAt: canonical ? new Date() : null,
          },
        });
        await audit(
          tx,
          d.businessId,
          currentActor.id,
          "WEB_DOCUMENT_RECEIVED",
          created.id
        );
        return created;
      }
    );
    if (job.quarantineFileId || job.status === "DUPLICATE")
      return { id: job.id };
    try {
      const { storeInboxOriginal } = await import("@/lib/google");
      // Recheck live access before external storage, including a business switch during upload.
      await inboxActor(d.businessId);
      const fileId = await storeInboxOriginal(
        d.businessId,
        job.id,
        { name, mimeType: mime, buffer: bytes },
        job.leaseToken!
      );
      await inboxWrite(
        d.businessId,
        ["OWNER", "ACCOUNTANT", "STAFF"],
        async (tx, currentActor) => {
          const saved = await tx.documentInbox.updateMany({
            where: {
              businessId: d.businessId,
              id: job.id,
              leaseToken: job.leaseToken,
              createdById: currentActor.id,
            },
            data: {
              quarantineFileId: fileId,
              status: "QUARANTINED",
              leaseToken: null,
              leaseUntil: null,
              revision: { increment: 1 },
            },
          });
          if (!saved.count) throw Error("inbox.errStale");
          await audit(tx, d.businessId, actor.id, "DOCUMENT_STORED", job.id);
        }
      );
      defer(d.businessId);
      return { id: job.id };
    } catch (error) {
      await prisma.documentInbox.updateMany({
        where: {
          businessId: d.businessId,
          id: job.id,
          leaseToken: job.leaseToken,
        },
        data: {
          status: "FAILED",
          canonicalHash: null,
          errorCode: inboxError(error),
          leaseToken: null,
          leaseUntil: null,
          completedAt: new Date(),
          revision: { increment: 1 },
        },
      });
      throw error;
    }
  });
}
