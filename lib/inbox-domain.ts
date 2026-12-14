/** Browser-safe inbox vocabulary. Imported accounting rows are never written by this phase. */
export const INBOX_KINDS = [
  "UNKNOWN",
  "PAYMENT_SLIP",
  "BANK_STATEMENT",
  "RECEIPT",
  "TAX_INVOICE",
  "SUPPLIER_INVOICE",
  "CREDIT_NOTE",
  "POS_REPORT",
  "DELIVERY_REPORT",
  "INVENTORY_REPORT",
  "COST_REPORT",
  "OTHER",
  "CONTROL",
] as const;
export const INBOX_STATES = [
  "UPLOADING",
  "QUEUED",
  "DOWNLOADING",
  "QUARANTINED",
  "PROCESSING",
  "PENDING_REVIEW",
  "DUPLICATE",
  "UNSUPPORTED",
  "FAILED",
  "DENIED",
  "CONTROL_DONE",
] as const;
export const MAX_LINE_DOCUMENT_BYTES = 20 * 1024 * 1024;
export const MAX_WEB_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const MAX_LINE_WEBHOOK_BYTES = 256 * 1024;
export const INBOX_PAGE_SIZE = 20;
export function inboxEnabled(
  env: Record<string, string | undefined> = process.env
) {
  return env.LINE_DOCUMENT_INBOX_ENABLED === "1";
}
export function safeInboxName(value: string) {
  return (
    value
      .normalize("NFC")
      .replace(
        /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g,
        ""
      )
      .replace(/[/\\]/g, "_")
      .trim()
      .slice(0, 180) || "document"
  );
}
export function retryDate(attempt: number, now = Date.now()) {
  return new Date(now + Math.min(3600000, 15000 * 2 ** Math.min(attempt, 8)));
}
export function inboxError(error: unknown): string {
  const message =
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
      ? error.message
      : "";
  return /^inbox\.err[A-Za-z]+$/.test(message)
    ? message
    : "inbox.errUnavailable";
}
export type InboxRow = {
  id: string;
  fileName: string;
  origin: string;
  kind: string;
  status: string;
  errorCode: string | null;
  scanState: string;
  createdAt: string;
  revision: number;
  contentBytes: number | null;
  canRetry: boolean;
  canDownload: boolean;
  notificationError?: string | null;
};
export type InboxConnectionView = {
  revision: number;
  enabled: boolean;
  botName: string | null;
  tokenCheckedAt: string | null;
  verifiedWebhookAt: string | null;
  lastReceivedAt: string | null;
  lastStoredAt: string | null;
  lastErrorCode: string | null;
};
export type InboxGrantView = {
  id: string;
  type: string;
  label: string | null;
  tail: string;
  approved: boolean;
  notifications: boolean;
  revision: number;
  userName: string | null;
};
