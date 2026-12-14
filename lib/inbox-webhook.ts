import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { verifyLineSignature } from "@/lib/line";
import {
  inboxDigest,
  openInbox,
  parseInboxLink,
  sealInbox,
} from "@/lib/inbox-crypto";
import {
  inboxEnabled,
  MAX_LINE_DOCUMENT_BYTES,
  MAX_LINE_WEBHOOK_BYTES,
  safeInboxName,
} from "@/lib/inbox-domain";
import { inboxLineUser } from "@/lib/inbox-access";
import type { Prisma } from "@prisma/client";
const id = z.string().regex(/^[a-z\d_-]{1,100}$/i);
const envelope = z.object({
  destination: z.string().regex(/^U[a-f\d]{32}$/i),
  events: z
    .array(
      z.object({
        type: z.string().max(30),
        webhookEventId: id.optional(),
        timestamp: z.number().int().nonnegative().optional(),
        replyToken: z.string().max(200).optional(),
        source: z.object({
          type: z.enum(["user", "group", "room"]),
          userId: z
            .string()
            .regex(/^U[a-f\d]{32}$/i)
            .optional(),
          groupId: z
            .string()
            .regex(/^C[a-f\d]{32}$/i)
            .optional(),
          roomId: z
            .string()
            .regex(/^R[a-f\d]{32}$/i)
            .optional(),
        }),
        message: z
          .object({
            type: z.string().max(30),
            id,
            text: z.string().max(10000).optional(),
            fileName: z.string().max(1000).optional(),
            fileSize: z.number().int().min(0).max(2147483647).optional(),
          })
          .optional(),
      })
    )
    .max(50),
});
export type InboxEnvelope = z.infer<typeof envelope>;
async function limitedBody(req: Request) {
  if (
    Number(req.headers.get("content-length")) > MAX_LINE_WEBHOOK_BYTES ||
    !req.body
  )
    throw Error("body");
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_LINE_WEBHOOK_BYTES) throw Error("body");
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks, size)
  );
}
async function audit(
  tx: Prisma.TransactionClient,
  businessId: number,
  action: string,
  targetId: string,
  actorId?: string
) {
  await tx.lineInboxAudit.create({
    data: { businessId, action, targetId, actorId },
  });
}
async function linkUser(
  tx: Prisma.TransactionClient,
  businessId: number,
  code: string,
  lineUserId: string,
  now: Date
) {
  const challenge = await tx.lineInboxChallenge.findFirst({
    where: {
      businessId,
      digest: inboxDigest(code),
      consumedAt: null,
      expiresAt: { gt: now },
    },
  });
  if (!challenge) return null;
  const member = await tx.userBusiness.findUnique({
    where: { userId_businessId: { businessId, userId: challenge.webUserId } },
  });
  if (!member) return null;
  const prior = await tx.lineInboxGrant.findFirst({
    where: {
      businessId,
      type: "USER",
      OR: [{ sourceId: lineUserId }, { webUserId: challenge.webUserId }],
    },
  });
  if (
    prior &&
    (prior.revokedAt ||
      prior.sourceId !== lineUserId ||
      prior.webUserId !== challenge.webUserId)
  )
    return null;
  const consumed = await tx.lineInboxChallenge.updateMany({
    where: {
      digest: challenge.digest,
      businessId,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  });
  if (!consumed.count) return null;
  const grant =
    prior ??
    (await tx.lineInboxGrant.create({
      data: {
        businessId,
        type: "USER",
        sourceId: lineUserId,
        webUserId: challenge.webUserId,
        approved: true,
        notifications: true,
        approvedById: challenge.webUserId,
      },
    }));
  await audit(tx, businessId, "USER_LINKED", grant.id, challenge.webUserId);
  return grant;
}
/** Must be called only after raw-body signature and destination verification. */
export async function receiveInboxEvents(
  businessId: number,
  secretDigest: string,
  body: InboxEnvelope,
  now = new Date()
) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${businessId} FOR UPDATE`;
      const connection = await tx.lineInboxConnection.findFirst({
        where: {
          businessId,
          enabled: true,
          secretDigest,
          business: { active: true },
        },
      });
      if (!connection) throw Error("inbox.errAccess");
      await tx.lineInboxConnection.update({
        where: { businessId },
        data: {
          verifiedWebhookAt: now,
          lastReceivedAt: now,
          lastErrorCode: null,
        },
      });
      const queued: string[] = [];
      for (const ev of body.events) {
        const source = ev.source,
          groupId =
            source.type === "group"
              ? source.groupId
              : source.type === "room"
                ? source.roomId
                : undefined;
        if (
          (source.type !== "user" && !groupId) ||
          (source.type === "user" && !source.userId)
        )
          continue;
        const eventKey =
          "LINE:" +
          inboxDigest(
            ev.webhookEventId ||
              JSON.stringify([
                ev.type,
                source.type,
                groupId || source.userId,
                ev.message?.id || ev.timestamp,
              ])
          );
        if (
          await tx.documentInbox.findUnique({
            where: { businessId_eventKey: { businessId, eventKey } },
            select: { id: true },
          })
        )
          continue;
        const code =
          source.type === "user" && ev.message?.type === "text"
            ? parseInboxLink(ev.message.text || "")
            : null;
        const linked =
          code && source.userId
            ? await linkUser(tx, businessId, code, source.userId, now)
            : null;
        let user = linked;
        if (!user && source.userId)
          user = await tx.lineInboxGrant.findUnique({
            where: {
              businessId_type_sourceId: {
                businessId,
                type: "USER",
                sourceId: source.userId,
              },
            },
          });
        const actor = user
          ? await inboxLineUser(tx, businessId, user.id)
          : null;
        let group = groupId
          ? await tx.lineInboxGrant.findUnique({
              where: {
                businessId_type_sourceId: {
                  businessId,
                  type: source.type.toUpperCase(),
                  sourceId: groupId,
                },
              },
            })
          : null;
        if (
          groupId &&
          !group &&
          actor?.role === "OWNER" &&
          (await tx.lineInboxGrant.count({
            where: { businessId, type: { in: ["GROUP", "ROOM"] } },
          })) < 100
        ) {
          group = await tx.lineInboxGrant.create({
            data: {
              businessId,
              type: source.type.toUpperCase(),
              sourceId: groupId,
            },
          });
        }
        if (group) {
          await tx.lineInboxGrant.update({
            where: { businessId_id: { businessId, id: group.id } },
            data: {
              lastSeenAt: now,
              ...(ev.type === "leave"
                ? {
                    approved: false,
                    notifications: false,
                    revokedAt: now,
                    revision: { increment: 1 },
                  }
                : {}),
            },
          });
          if (ev.type === "leave")
            await audit(tx, businessId, "GROUP_LEFT", group.id);
        }
        const authorized =
          !!actor &&
          (source.type === "user" || !!(group?.approved && !group.revokedAt));
        // Unknown LINE users cannot consume all source slots or the intake quota.
        if (
          !authorized &&
          (await tx.documentInbox.count({
            where: {
              businessId,
              status: "DENIED",
              createdAt: { gte: new Date(now.getTime() - 3600000) },
            },
          })) >= 50
        )
          continue;
        if (
          authorized &&
          (await tx.documentInbox.count({
            where: {
              businessId,
              createdAt: { gte: new Date(now.getTime() - 3600000) },
            },
          })) >= 1000
        )
          throw Error("inbox.errRate");
        const file =
          ev.type === "message" &&
          ev.message &&
          ["image", "file"].includes(ev.message.type);
        const control = !file;
        const limited =
          file &&
          authorized &&
          ((await tx.documentInbox.count({
            where: {
              businessId,
              userGrantId: user!.id,
              kind: { not: "CONTROL" },
              createdAt: { gte: new Date(now.getTime() - 3600000) },
            },
          })) >= 50 ||
            (await tx.documentInbox.count({
              where: {
                businessId,
                kind: { not: "CONTROL" },
                createdAt: { gte: new Date(now.getTime() - 86400000) },
              },
            })) >= 500);
        const oversize = (ev.message?.fileSize || 0) > MAX_LINE_DOCUMENT_BYTES;
        const status = !authorized
          ? "DENIED"
          : limited
            ? "FAILED"
            : oversize
              ? "UNSUPPORTED"
              : control
                ? "CONTROL_DONE"
                : "QUEUED";
        const canReply = authorized && ev.type === "message";
        const saved = await tx.documentInbox.create({
          data: {
            businessId,
            id: randomUUID(),
            origin: "LINE",
            eventKey,
            kind: control || !authorized ? "CONTROL" : "UNKNOWN",
            status,
            sourceGrantId: group?.id ?? user?.id ?? null,
            userGrantId: actor?.grant.id ?? null,
            createdById: actor?.grant.webUserId ?? null,
            messageId: file && authorized ? ev.message!.id : null,
            fileName:
              file && authorized
                ? safeInboxName(
                    ev.message!.fileName || `LINE-${ev.message!.id}`
                  )
                : "LINE event",
            declaredBytes: file && authorized ? ev.message?.fileSize : null,
            errorCode: !authorized
              ? "inbox.errSource"
              : limited
                ? "inbox.errRate"
                : oversize
                  ? "inbox.errFileSize"
                  : control && linked
                    ? "inbox.linked"
                    : control
                      ? "inbox.help"
                      : null,
            replyTokenCipher:
              canReply && ev.replyToken
                ? sealInbox(businessId, "reply", ev.replyToken)
                : null,
            replyExpiresAt:
              canReply && ev.replyToken
                ? new Date(now.getTime() + 45000)
                : null,
            ackState: canReply ? "PENDING" : "NONE",
            resultState:
              canReply && !control && status !== "QUEUED" ? "PENDING" : "NONE",
            completedAt: status === "QUEUED" ? null : now,
          },
        });
        if (authorized) queued.push(saved.id);
      }
      return queued;
    },
    { isolationLevel: "Serializable", timeout: 15000 }
  );
}
export async function inboxWebhook(
  req: Request,
  scopedBusinessId?: number
): Promise<{ response: Response; businessId?: number } | null> {
  if (!inboxEnabled())
    return scopedBusinessId
      ? { response: new Response("not found", { status: 404 }) }
      : null;
  const signature = req.headers.get("x-line-signature");
  if (!signature)
    return { response: new Response("bad signature", { status: 401 }) };
  let raw: string, parsed: unknown;
  try {
    raw = await limitedBody(req);
    parsed = JSON.parse(raw);
  } catch {
    return { response: new Response("invalid body", { status: 400 }) };
  }
  const candidate = (parsed as { destination?: unknown } | null)?.destination;
  const destination =
    typeof candidate === "string" && /^U[a-f\d]{32}$/i.test(candidate)
      ? candidate
      : undefined;
  if (!destination && !scopedBusinessId) return null;
  const connection = await prisma.lineInboxConnection.findFirst({
    where: {
      ...(scopedBusinessId
        ? { businessId: scopedBusinessId }
        : { botUserId: destination }),
      enabled: true,
      business: { active: true },
    },
  });
  if (!connection)
    return scopedBusinessId
      ? { response: new Response("not found", { status: 404 }) }
      : null;
  let secret: string;
  try {
    secret = openInbox(
      connection.businessId,
      "secret",
      connection.secretCipher!
    );
  } catch {
    return {
      response: new Response("temporarily unavailable", { status: 503 }),
    };
  }
  if (
    !verifyLineSignature(raw, signature, secret) ||
    destination !== connection.botUserId
  )
    return { response: new Response("bad signature", { status: 401 }) };
  const data = envelope.safeParse(parsed);
  if (!data.success)
    return { response: new Response("invalid events", { status: 400 }) };
  try {
    const ids = await receiveInboxEvents(
      connection.businessId,
      connection.secretDigest!,
      data.data
    );
    return {
      response: new Response("ok"),
      ...(ids.length ? { businessId: connection.businessId } : {}),
    };
  } catch (error) {
    return {
      response: new Response("retry later", {
        status:
          error instanceof Error && error.message === "inbox.errRate"
            ? 429
            : 503,
      }),
    };
  }
}
