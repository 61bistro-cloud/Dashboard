import type { FinancialPlan } from "./financial-health";
type Item = { name: string; group: FinancialPlan["fixed"][number]["group"] };
/** Names only. Owners supply and confirm amounts; no assumed cost percentages. */
export function financialPreset(type: FinancialPlan["businessType"]): {
  fixed: Item[];
  rates: Item[];
} {
  if (type === "OTHER")
    return {
      fixed: [{ name: "finance.fixedStarter", group: "admin" }],
      rates: [{ name: "finance.variableStarter", group: "raw" }],
    };
  const fixed: Item[] = [
    { name: "finance.presetRent", group: "occupancy" },
    { name: "finance.presetLabor", group: "labor" },
  ];
  if (type === "RESTAURANT" || type === "CAFE")
    fixed.push({ name: "finance.presetUtilities", group: "occupancy" });
  if (type === "SERVICE")
    fixed.push({ name: "finance.presetSoftware", group: "admin" });
  return {
    fixed,
    rates: [
      {
        name:
          type === "CAFE"
            ? "finance.presetBeverages"
            : type === "RETAIL"
              ? "finance.presetGoods"
              : "finance.presetMaterials",
        group: type === "CAFE" ? "beverage" : "raw",
      },
      { name: "finance.presetFees", group: "selling" },
    ],
  };
}
