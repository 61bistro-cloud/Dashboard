import { createHash, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { processFoodstorySchedule } from "@/lib/foodstory-scheduler";
import { REVENUE_VIEWS } from "@/lib/revenue-action-server";
import { revalidatePath } from "next/cache";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET,
    supplied = request.headers.get("authorization");
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (
    !secret ||
    !supplied ||
    supplied.length > 4096 ||
    !timingSafeEqual(digest(supplied), digest(`Bearer ${secret}`))
  )
    return new Response("unauthorized", { status: 401 });
  try {
    const result = await processFoodstorySchedule(prisma, process.env);
    if (result.committed)
      for (const view of REVENUE_VIEWS) revalidatePath(view);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json(
      { error: "foodstory.errTransportUnavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
