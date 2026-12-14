import { z } from "zod";
import { inboxActor } from "@/lib/inbox-access";
import { inboxDigest } from "@/lib/inbox-crypto";
import { safeInboxName } from "@/lib/inbox-domain";
import { prisma } from "@/lib/prisma";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const id = z.uuid().safeParse((await context.params).id),
    businessId = Number(new URL(req.url).searchParams.get("business"));
  if (!id.success || !Number.isSafeInteger(businessId) || businessId <= 0)
    return new Response("not found", { status: 404 });
  try {
    await inboxActor(businessId, ["OWNER", "ACCOUNTANT"]);
    const file = await prisma.documentInbox.findFirst({
      where: {
        businessId,
        id: id.data,
        scanState: "CLEAN",
        status: "PENDING_REVIEW",
      },
    });
    if (!file?.quarantineFileId || !file.contentHash)
      return new Response("not found", { status: 404 });
    const { readInboxOriginal } = await import("@/lib/google");
    const data = await readInboxOriginal(
      businessId,
      file.id,
      file.quarantineFileId
    );
    if (inboxDigest(data) !== file.contentHash)
      return new Response("file changed", { status: 409 });
    await inboxActor(businessId, ["OWNER", "ACCOUNTANT"]);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": file.mimeType || "application/octet-stream",
        "Content-Length": String(data.length),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safeInboxName(file.fileName)).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16)}`)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch {
    return new Response("forbidden", { status: 403 });
  }
}
