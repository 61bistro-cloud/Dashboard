import { readFileSync } from "node:fs";
import XLSX from "xlsx";

export function fixture(name: "desktop-shared" | "mobile-inline-whitespace") {
  return readFileSync(new URL(`./${name}.xlsx`, import.meta.url));
}

export function arrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer;
}

// Modify only test fixtures at the ZIP-entry level, without rewriting their XML.
export function variant(
  buffer: Buffer,
  changes: Record<string, (xml: string) => string>
): Buffer {
  const archive = XLSX.CFB.read(buffer, { type: "buffer" });
  for (const [path, transform] of Object.entries(changes)) {
    const entry =
      archive.FileIndex[archive.FullPaths.indexOf(`Root Entry/${path}`)];
    if (!entry) throw Error(`Missing fixture entry: ${path}`);
    entry.content = Buffer.from(
      transform(Buffer.from(entry.content).toString("utf8"))
    );
    entry.size = entry.content.length;
  }
  return XLSX.CFB.write(archive, { type: "buffer", fileType: "zip" }) as Buffer;
}

export const sheetPath = "xl/worksheets/sheet1.xml";

export function desktopRows(): unknown[][] {
  const wb = XLSX.read(fixture("desktop-shared"), { type: "buffer" });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {
    header: 1,
    defval: null,
  });
}

export function workbook(
  rows: unknown[][],
  bookType: "xlsx" | "biff8" = "xlsx"
): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Sales");
  return XLSX.write(wb, { type: "buffer", bookType, bookSST: true }) as Buffer;
}
