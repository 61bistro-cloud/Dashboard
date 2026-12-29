import type { CostPlanItem } from "./cost-plan";

export type CostEvidence = Record<
  string,
  {
    refType: "PURCHASE" | "FIXED_COST";
    refId: string;
    files: { id: number; name: string; webViewLink: string }[];
  }
>;

/** Link the saved monthly row, never the reusable supplier/category ID. */
export function costEvidenceRows(
  items: CostPlanItem[],
  purchases: { id: number; supplierId: number }[],
  costs: { id: number; categoryId: number }[],
  files: {
    id: number;
    name: string;
    webViewLink: string;
    refType: string | null;
    refId: string | null;
  }[]
): CostEvidence {
  const result: CostEvidence = {};
  for (const item of items) {
    const row =
      item.source === "supplier"
        ? purchases.find((p) => p.supplierId === item.id)
        : costs.find((c) => c.categoryId === item.id);
    if (!row) continue;
    const refType = item.source === "supplier" ? "PURCHASE" : "FIXED_COST";
    result[`${item.source}:${item.id}`] = {
      refType,
      refId: String(row.id),
      files: files
        .filter((f) => f.refType === refType && f.refId === String(row.id))
        .map(({ id, name, webViewLink }) => ({ id, name, webViewLink })),
    };
  }
  return result;
}
