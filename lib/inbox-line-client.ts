import "server-only";
import { MAX_LINE_DOCUMENT_BYTES } from "@/lib/inbox-domain";
async function lineRequest(
  path: string,
  token: string,
  init: RequestInit = {},
  content = false
) {
  try {
    return await fetch(
      `https://${content ? "api-data" : "api"}.line.me/v2/bot/${path}`,
      {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(content ? 20000 : 8000),
      }
    );
  } catch {
    throw Error("inbox.errLineUnavailable");
  }
}
export async function getInboxBot(token: string) {
  const r = await lineRequest("info", token);
  if (r.status === 401 || r.status === 403) throw Error("inbox.errLineToken");
  if (r.status === 429) throw Error("inbox.errLineQuota");
  if (!r.ok) throw Error("inbox.errLineUnavailable");
  let data: unknown;
  try {
    data = await r.json();
  } catch {
    throw Error("inbox.errLineUnavailable");
  }
  const d = data as { userId?: string; basicId?: string; displayName?: string };
  if (
    !/^U[a-f\d]{32}$/i.test(d.userId || "") ||
    !/^@[a-z\d._-]{1,100}$/i.test(d.basicId || "")
  )
    throw Error("inbox.errLineUnavailable");
  return {
    userId: d.userId!,
    basicId: d.basicId!,
    name: String(d.displayName || "LINE").slice(0, 150),
  };
}
export async function getInboxGroupName(token: string, groupId: string) {
  if (!/^C[a-f\d]{32}$/i.test(groupId)) throw Error("inbox.errSource");
  const response = await lineRequest(`group/${groupId}/summary`, token);
  if (!response.ok) throw Error("inbox.errLineUnavailable");
  const data = (await response.json()) as { groupName?: unknown };
  if (typeof data.groupName !== "string")
    throw Error("inbox.errLineUnavailable");
  return data.groupName.slice(0, 150);
}
export async function getInboxLineFile(messageId: string, token: string) {
  if (!/^[a-zA-Z\d_-]{1,100}$/.test(messageId)) throw Error("inbox.errFile");
  const r = await lineRequest(`message/${messageId}/content`, token, {}, true);
  if (r.status === 404 || r.status === 410) throw Error("inbox.errExpiredFile");
  if (r.status === 401 || r.status === 403) throw Error("inbox.errLineToken");
  if (!r.ok || !r.body) throw Error("inbox.errLineUnavailable");
  if (Number(r.headers.get("content-length")) > MAX_LINE_DOCUMENT_BYTES) {
    await r.body.cancel();
    throw Error("inbox.errFileSize");
  }
  const reader = r.body.getReader(),
    parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.length;
      if (length > MAX_LINE_DOCUMENT_BYTES) throw Error("inbox.errFileSize");
      parts.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!length) throw Error("inbox.errFile");
  return Buffer.concat(parts, length);
}
export async function inboxReply(
  token: string,
  replyToken: string,
  text: string
): Promise<"sent" | "expired" | "uncertain"> {
  let r: Response;
  try {
    r = await lineRequest("message/reply", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ replyToken, messages: [{ type: "text", text }] }),
    });
  } catch {
    return "uncertain";
  }
  if (r.ok) return "sent";
  if (r.status === 400 || r.status === 410) return "expired";
  if (r.status === 429) throw Error("inbox.errLineQuota");
  if (r.status === 401 || r.status === 403) throw Error("inbox.errLineToken");
  return "uncertain";
}
export async function inboxPush(
  token: string,
  recipient: string,
  text: string,
  retryKey: string
) {
  const quota = await lineRequest("message/quota", token);
  const used = await lineRequest("message/quota/consumption", token);
  if (!quota.ok || !used.ok) throw Error("inbox.errLineQuota");
  const q = (await quota.json()) as { type: string; value?: number },
    u = (await used.json()) as { totalUsage?: number };
  if (
    q.type !== "none" &&
    (q.type !== "limited" ||
      !Number.isFinite(q.value) ||
      !Number.isFinite(u.totalUsage) ||
      u.totalUsage! >= q.value!)
  )
    throw Error("inbox.errLineQuota");
  const r = await lineRequest("message/push", token, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Line-Retry-Key": retryKey,
    },
    body: JSON.stringify({ to: recipient, messages: [{ type: "text", text }] }),
  });
  if (r.ok || (r.status === 409 && r.headers.has("x-line-accepted-request-id")))
    return;
  throw Error(
    r.status === 429
      ? "inbox.errLineQuota"
      : r.status === 401 || r.status === 403
        ? "inbox.errLineToken"
        : "inbox.errLineUnavailable"
  );
}
