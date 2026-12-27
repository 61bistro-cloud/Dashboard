import "server-only";
import { createHash } from "node:crypto";
export type AccountingJson =
  | null
  | boolean
  | string
  | number
  | AccountingJson[]
  | { [key: string]: AccountingJson };
/** Deterministic JSONB-safe snapshots. Call with curated fields, never a raw credential/business object. */
export function accountingWire(value: unknown): AccountingJson {
  const ancestors = new Set<object>();
  const visit = (item: unknown, depth: number): AccountingJson => {
    if (depth > 64) throw Error("accounting.errWire");
    if (item === null || typeof item === "string" || typeof item === "boolean")
      return item;
    if (typeof item === "bigint") return item.toString();
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw Error("accounting.errWire");
      return Object.is(item, -0) ? 0 : item;
    }
    if (!item || typeof item !== "object") throw Error("accounting.errWire");
    if (Object.prototype.toString.call(item) === "[object Date]") {
      const date = item as Date;
      if (!Number.isFinite(date.getTime())) throw Error("accounting.errWire");
      return date.toISOString();
    }
    if (ancestors.has(item)) throw Error("accounting.errWire");
    ancestors.add(item);
    try {
      if (Array.isArray(item))
        return Array.from(item, (child) => visit(child, depth + 1));
      if (Object.prototype.toString.call(item) !== "[object Object]")
        throw Error("accounting.errWire");
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [
            key,
            visit((item as Record<string, unknown>)[key], depth + 1),
          ])
      );
    } finally {
      ancestors.delete(item);
    }
  };
  return visit(value, 0);
}
export const accountingDigest = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(accountingWire(value)))
    .digest("hex");
