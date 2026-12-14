import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
type Env = Record<string, string | undefined>;
function key(id: string, env: Env) {
  const activeId = env.LINE_INBOX_KEY_ID || "1";
  let encoded: unknown = env.LINE_INBOX_ENCRYPTION_KEY;
  if (id !== activeId) {
    try {
      encoded = JSON.parse(env.LINE_INBOX_PREVIOUS_KEYS || "{}")[id];
    } catch {
      throw Error("inbox.errEncryption");
    }
  }
  if (typeof encoded !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(encoded))
    throw Error("inbox.errEncryption");
  const decoded = Buffer.from(encoded, "base64");
  if (decoded.length !== 32 || decoded.toString("base64") !== encoded)
    throw Error("inbox.errEncryption");
  return decoded;
}
export function inboxEncryptionReady(env: Env = process.env) {
  try {
    const id = env.LINE_INBOX_KEY_ID || "1";
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) return false;
    key(id, env);
    return true;
  } catch {
    return false;
  }
}
export function sealInbox(
  businessId: number,
  purpose: "secret" | "token" | "reply",
  text: string,
  env: Env = process.env
) {
  const id = env.LINE_INBOX_KEY_ID || "1";
  if (
    !/^[a-zA-Z0-9_-]{1,40}$/.test(id) ||
    !Number.isSafeInteger(businessId) ||
    businessId < 1 ||
    text.length > 5000
  )
    throw Error("inbox.errEncryption");
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(id, env), iv);
  cipher.setAAD(Buffer.from(`kamlai:line-inbox:v1:${businessId}:${purpose}`));
  const encrypted = Buffer.concat([
    cipher.update(text, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    id,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}
export function openInbox(
  businessId: number,
  purpose: "secret" | "token" | "reply",
  value: string,
  env: Env = process.env
) {
  try {
    const [version, id, iv, tag, ciphertext, extra] = value.split(".");
    if (
      version !== "v1" ||
      extra !== undefined ||
      !id ||
      !iv ||
      !tag ||
      !ciphertext ||
      value.length > 12000
    )
      throw Error();
    const nonce = Buffer.from(iv, "base64url"),
      authTag = Buffer.from(tag, "base64url");
    if (nonce.length !== 12 || authTag.length !== 16) throw Error();
    const cipher = createDecipheriv("aes-256-gcm", key(id, env), nonce);
    cipher.setAAD(Buffer.from(`kamlai:line-inbox:v1:${businessId}:${purpose}`));
    cipher.setAuthTag(authTag);
    return Buffer.concat([
      cipher.update(Buffer.from(ciphertext, "base64url")),
      cipher.final(),
    ]).toString("utf8");
  } catch {
    throw Error("inbox.errEncryption");
  }
}
export const inboxDigest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export function inboxLinkCode() {
  const code = `KML-${randomBytes(32).toString("base64url")}`;
  return { code, digest: inboxDigest(code) };
}
export function parseInboxLink(text: string) {
  return (
    /^(?:เชื่อมบัญชี|link)\s+(KML-[A-Za-z0-9_-]{43})$/i.exec(
      text.trim()
    )?.[1] ?? null
  );
}
