import { createHash, timingSafeEqual } from "node:crypto";
import { processInboxQueue } from "@/lib/inbox-worker";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET,
    supplied = req.headers.get("authorization");
  const hash = (s: string) => createHash("sha256").update(s).digest();
  if (
    !secret ||
    !supplied ||
    !timingSafeEqual(hash(supplied), hash(`Bearer ${secret}`))
  )
    return new Response("unauthorized", { status: 401 });
  return Response.json(
    { processed: await processInboxQueue(undefined, 3) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
