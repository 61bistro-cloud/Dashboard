/** Bounded, browser-safe suggestions. A matching sum is never a confirmation
 * of ownership/authenticity and never authorizes a financial posting. */
import type { ReviewBank, ReviewDocument } from "./accounting-review-contract";
export type EvidenceGroupSuggestion = {
  invoiceIds: string[];
  proofIds: string[];
  amountSatang: string;
};
function combinations(rows: { id: string; amount: bigint }[], target: bigint) {
  const found: string[][] = [];
  let visits = 0;
  function visit(start: number, remaining: bigint, ids: string[]) {
    if (++visits > 20_000 || found.length >= 6) return;
    if (remaining === 0n) {
      if (ids.length) found.push(ids);
      return;
    }
    if (ids.length >= 4) return;
    for (let i = start; i < rows.length; i++) {
      if (rows[i].amount > remaining) continue;
      visit(i + 1, remaining - rows[i].amount, [...ids, rows[i].id]);
    }
  }
  visit(0, target, []);
  return { found, limited: visits > 20_000 };
}
export function suggestEvidenceGroups(
  banks: Pick<ReviewBank, "id" | "date" | "direction" | "remainingSatang">[],
  documents: ReviewDocument[]
) {
  if (
    !banks.length ||
    banks.length > 50 ||
    new Set(banks.map((b) => b.id)).size !== banks.length ||
    new Set(banks.map((b) => b.direction)).size !== 1
  )
    return {
      suggestions: [] as EvidenceGroupSuggestion[],
      ambiguous: false,
      limited: false,
    };
  const total = banks.reduce((s, b) => s + BigInt(b.remainingSatang), 0n);
  if (total <= 0n)
    return {
      suggestions: [] as EvidenceGroupSuggestion[],
      ambiguous: false,
      limited: false,
    };
  const times = banks.map((b) =>
    Date.parse(b.date.slice(0, 10) + "T00:00:00Z")
  );
  const eligible = documents
    .filter(
      (d) =>
        ["READY", "POSTED"].includes(d.status) &&
        d.originalAvailable &&
        d.remainingSatang !== null &&
        BigInt(d.remainingSatang) > 0n &&
        !!d.date &&
        times.some(
          (t) =>
            Math.abs(Date.parse(d.date! + "T00:00:00Z") - t) <= 31 * 86400000
        )
    )
    .sort(
      (a, b) =>
        (a.date ?? "").localeCompare(b.date ?? "") || a.id.localeCompare(b.id)
    );
  const kind = banks[0].direction === "OUT" ? "PURCHASE" : "SALE";
  const invoiceRows = eligible.filter((d) => d.kind === kind),
    proofRows = eligible.filter((d) => d.kind === "PAYMENT_PROOF");
  const invoice = combinations(
    invoiceRows
      .slice(0, 24)
      .map((d) => ({ id: d.id, amount: BigInt(d.remainingSatang!) })),
    total
  );
  const proof = combinations(
    proofRows
      .slice(0, 24)
      .map((d) => ({ id: d.id, amount: BigInt(d.remainingSatang!) })),
    total
  );
  const suggestions = invoice.found.map((ids) => ({
    invoiceIds: ids,
    proofIds: proof.found.length === 1 ? proof.found[0] : [],
    amountSatang: total.toString(),
  }));
  if (!suggestions.length)
    for (const ids of proof.found)
      suggestions.push({
        invoiceIds: [],
        proofIds: ids,
        amountSatang: total.toString(),
      });
  return {
    suggestions,
    ambiguous: invoice.found.length > 1 || proof.found.length > 1,
    limited:
      invoice.limited ||
      proof.limited ||
      invoiceRows.length > 24 ||
      proofRows.length > 24,
  };
}
