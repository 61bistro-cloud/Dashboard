import { after } from "next/server";
import { inboxWebhook } from "@/lib/inbox-webhook";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function POST(
  req: Request,
  context: { params: Promise<{ businessId: string }> }
) {
  const id = Number((await context.params).businessId);
  if (!Number.isSafeInteger(id) || id <= 0)
    return new Response("not found", { status: 404 });
  const result = await inboxWebhook(req, id);
  if (!result) return new Response("not found", { status: 404 });
  if (result.businessId)
    after(async () => {
      try {
        const { processInboxQueue } = await import("@/lib/inbox-worker");
        await processInboxQueue(result.businessId);
      } catch {
        /* durable retry */
      }
    });
  return result.response;
}
