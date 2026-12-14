import "server-only";
import { crc32, inflateRawSync } from "node:zlib";
import { MAX_LINE_DOCUMENT_BYTES } from "@/lib/inbox-domain";
const MAX_EXPANDED = 16 * 1024 * 1024,
  MAX_ENTRY = 4 * 1024 * 1024;
/** Validate bounded ZIP contents before any XLSX library is allowed to open them. */
function validateWorkbookZip(data: Buffer) {
  let end = -1;
  for (let p = data.length - 22; p >= Math.max(0, data.length - 65557); p--) {
    if (
      data.readUInt32LE(p) === 0x06054b50 &&
      p + 22 + data.readUInt16LE(p + 20) === data.length
    ) {
      end = p;
      break;
    }
  }
  if (end < 0 || data.readUInt16LE(end + 4) || data.readUInt16LE(end + 6))
    throw Error("inbox.errFile");
  const entries = data.readUInt16LE(end + 10),
    size = data.readUInt32LE(end + 12),
    offset = data.readUInt32LE(end + 16);
  if (
    !entries ||
    entries > 256 ||
    entries !== data.readUInt16LE(end + 8) ||
    offset + size !== end
  )
    throw Error("inbox.errFile");
  const names = new Set<string>();
  let p = offset,
    expanded = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > end || data.readUInt32LE(p) !== 0x02014b50)
      throw Error("inbox.errFile");
    const flags = data.readUInt16LE(p + 8),
      method = data.readUInt16LE(p + 10),
      crc = data.readUInt32LE(p + 16),
      compressed = data.readUInt32LE(p + 20),
      length = data.readUInt32LE(p + 24),
      nameLength = data.readUInt16LE(p + 28),
      extra = data.readUInt16LE(p + 30),
      comment = data.readUInt16LE(p + 32),
      local = data.readUInt32LE(p + 42);
    if (
      flags & 1 ||
      ![0, 8].includes(method) ||
      data.readUInt16LE(p + 34) ||
      p + 46 + nameLength + extra + comment > end ||
      local + 30 > offset ||
      length > MAX_ENTRY ||
      (expanded += length) > MAX_EXPANDED
    )
      throw Error("inbox.errFile");
    const nameBytes = data.subarray(p + 46, p + 46 + nameLength),
      name = new TextDecoder("utf-8", { fatal: true }).decode(nameBytes);
    if (
      names.has(name) ||
      /[\\\x00-\x1f]/.test(name) ||
      name.split("/").includes("..") ||
      name.startsWith("/") ||
      !/^(?:\[Content_Types\]\.xml|_rels\/|docProps\/|xl\/)/.test(name) ||
      /(?:vbaProject|externalLinks|embeddings)|\.(?:exe|dll|js|vbs|bin)$/i.test(
        name
      )
    )
      throw Error("inbox.errFile");
    names.add(name);
    if (
      data.readUInt32LE(local) !== 0x04034b50 ||
      data.readUInt16LE(local + 6) !== flags ||
      data.readUInt16LE(local + 8) !== method
    )
      throw Error("inbox.errFile");
    const localNameLength = data.readUInt16LE(local + 26),
      localExtra = data.readUInt16LE(local + 28),
      start = local + 30 + localNameLength + localExtra;
    if (
      localNameLength !== nameLength ||
      !data
        .subarray(local + 30, local + 30 + localNameLength)
        .equals(nameBytes) ||
      start + compressed > offset
    )
      throw Error("inbox.errFile");
    const raw = data.subarray(start, start + compressed),
      inflated =
        method === 8
          ? inflateRawSync(raw, { maxOutputLength: MAX_ENTRY })
          : raw;
    if (inflated.length !== length || crc32(inflated) !== crc)
      throw Error("inbox.errFile");
    p += 46 + nameLength + extra + comment;
  }
  if (
    p !== end ||
    !names.has("[Content_Types].xml") ||
    !names.has("xl/workbook.xml") ||
    ![...names].some(
      (n) => n.startsWith("xl/worksheets/") && n.endsWith(".xml")
    )
  )
    throw Error("inbox.errFile");
}
export function inspectInboxFile(data: Buffer): string {
  if (!data.length || data.length > MAX_LINE_DOCUMENT_BYTES)
    throw Error("inbox.errFileSize");
  try {
    if (
      data.length >= 8 &&
      data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      return "image/png";
    if (
      data.length >= 4 &&
      data[0] === 255 &&
      data[1] === 216 &&
      data[2] === 255
    )
      return "image/jpeg";
    if (data.subarray(0, 5).toString("ascii") === "%PDF-")
      return "application/pdf";
    if (
      data.length >= 8 &&
      data.subarray(0, 8).equals(Buffer.from("d0cf11e0a1b11ae1", "hex"))
    )
      return "application/vnd.ms-excel";
    if (data.length >= 22 && data.readUInt32LE(0) === 0x04034b50) {
      validateWorkbookZip(data);
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    if (
      !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) &&
      !/^\s*[<{]/.test(text) &&
      text
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 3)
        .filter((line) => /[,;\t]/.test(line)).length >= 2
    )
      return "text/csv";
  } catch {
    throw Error("inbox.errFile");
  }
  throw Error("inbox.errUnsupported");
}
/** Classification is a suggestion, never an import or inferred account mapping. */
export async function classifyInboxFile(
  data: Buffer,
  mime: string
): Promise<{ kind: string; code: string | null }> {
  if (mime === "application/pdf") {
    const { parseBankStatement } = await import("@/lib/kbank-parser");
    const result = await parseBankStatement(
      data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      ) as ArrayBuffer,
      undefined
    );
    if (!result.ok && result.password)
      return { kind: "UNKNOWN", code: "inbox.errPasswordRequired" };
    if (result.ok && result.rows.length)
      return { kind: "BANK_STATEMENT", code: null };
  } else if (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    const { parseFoodstoryBuffer } = await import("@/lib/foodstory-parser");
    const result = await parseFoodstoryBuffer(
      data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      ) as ArrayBuffer
    );
    if (result.rows.length) return { kind: "POS_REPORT", code: null };
  }
  return { kind: "UNKNOWN", code: null };
}
