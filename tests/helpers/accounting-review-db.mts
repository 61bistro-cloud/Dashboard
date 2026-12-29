import * as crypto from "node:crypto";
import { z } from "zod";
import * as rules from "../../lib/revenue.ts";
import * as contract from "../../lib/accounting-review-contract.ts";
import * as evidence from "../../lib/evidence-match.ts";
import * as review from "../../lib/document-review.ts";
import * as costs from "../../lib/cost-plan.ts";
import * as flexible from "../../lib/flexible-costs.ts";
import * as policy from "../../lib/system-admin-policy.ts";
import { loadModules } from "./modules.mts";
import { revenueHarness } from "./revenue-db.mts";
class FixedDate extends Date {
  constructor(value?: any) {
    super(value ?? "2027-01-10T12:00:00Z");
  }
}
export async function accountingReviewHarness() {
  const h = await revenueHarness(),
    queries: any[] = [];
  let fail: string | null = null,
    available = 8;
  const names = [
    "bankMovementReview",
    "receiptDraft",
    "evidenceMatchGroup",
    "evidenceBankAllocation",
    "evidenceDocumentAllocation",
    "costTargetState",
    "expenseRecognition",
    "accountingReviewAudit",
    "driveFile",
    "accountOpening",
  ];
  for (const name of names) h.state[name] = [];
  const matches = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([key, v]: any) => {
      if (key === "OR") return v.some((w: any) => matches(row, w));
      if (key === "AND") return v.every((w: any) => matches(row, w));
      if (key === "users")
        return h.state.links.some(
          (l: any) => l.businessId === row.id && l.userId === v.some.userId
        );
      if (key === "group")
        return matches(
          h.state.evidenceMatchGroup.find(
            (g: any) => g.businessId === row.businessId && g.id === row.groupId
          ) ?? {},
          v
        );
      if (!(key in row) && key.includes("_")) return matches(row, v);
      if (v === null) return row[key] == null;
      if (v && typeof v === "object" && !(v instanceof Date))
        return Object.entries(v).every(([op, x]: any) =>
          op === "in"
            ? x.includes(row[key])
            : op === "not"
              ? row[key] !== x
              : op === "startsWith"
                ? String(row[key] ?? "").startsWith(x)
                : op === "gte"
                  ? row[key] >= x
                  : op === "lte"
                    ? row[key] <= x
                    : op === "lt"
                      ? row[key] < x
                      : op === "gt"
                        ? row[key] > x
                        : false
        );
      return row[key] === v;
    });
  const mutating = (name: string) => {
    if (fail === name) {
      fail = null;
      throw Error("Injected " + name + " failure");
    }
  };
  for (const name of Object.keys(h.state).filter((n) => n !== "links")) {
    h.db[name] = {
      findMany: async (q: any = {}) => {
        queries.push({ name, ...q });
        let rows = h.state[name].filter((r: any) => matches(r, q.where));
        if (q.orderBy) {
          const order = Array.isArray(q.orderBy) ? q.orderBy : [q.orderBy];
          rows = [...rows].sort((a: any, b: any) => {
            for (const o of order)
              for (const [k, v] of Object.entries(o)) {
                if (a[k] < b[k]) return v === "asc" ? -1 : 1;
                if (a[k] > b[k]) return v === "asc" ? 1 : -1;
              }
            return 0;
          });
        }
        return rows
          .slice(q.skip ?? 0, (q.skip ?? 0) + (q.take ?? rows.length))
          .map((r: any) => ({
            ...r,
            ...(name === "bankTransaction" && q.include?.account
              ? {
                  account: h.state.bankAccount.find(
                    (a: any) =>
                      a.id === r.accountId && a.businessId === r.businessId
                  ),
                }
              : {}),
            ...(name === "evidenceMatchGroup" && q.include
              ? {
                  banks: h.state.evidenceBankAllocation
                    .filter(
                      (a: any) =>
                        a.businessId === r.businessId && a.groupId === r.id
                    )
                    .map((a: any) => ({
                      ...a,
                      bankTransaction: h.state.bankTransaction.find(
                        (b: any) =>
                          b.businessId === a.businessId &&
                          b.id === a.bankTransactionId
                      ),
                    })),
                  documents: h.state.evidenceDocumentAllocation
                    .filter(
                      (a: any) =>
                        a.businessId === r.businessId && a.groupId === r.id
                    )
                    .map((a: any) => ({
                      ...a,
                      receipt: h.state.receiptDraft.find(
                        (d: any) =>
                          d.businessId === a.businessId && d.id === a.receiptId
                      ),
                    })),
                }
              : {}),
          }));
      },
      findFirst: async (q: any) => (await h.db[name].findMany(q))[0] ?? null,
      findUnique: async (q: any) => (await h.db[name].findMany(q))[0] ?? null,
      create: async ({ data }: any) => {
        mutating(name);
        const row = {
          id: 2000 + h.state[name].length,
          version: 1,
          createdAt: new FixedDate(),
          updatedAt: new FixedDate(),
          ...(name === "receiptDraft"
            ? { status: "DRAFT" }
            : name === "evidenceMatchGroup"
              ? { status: "CONFIRMED" }
              : name === "expenseRecognition"
                ? { status: "APPROVED", voidedAt: null, voidedById: null }
                : {}),
          ...data,
        };
        if (
          h.state[name].some(
            (r: any) => r.businessId === row.businessId && r.id === row.id
          )
        )
          throw Object.assign(Error("duplicate"), { code: "P2002" });
        h.state[name].push(row);
        return { ...row };
      },
      createMany: async ({ data }: any) => {
        for (const row of data) await h.db[name].create({ data: row });
        return { count: data.length };
      },
      updateMany: async ({ where, data }: any) => {
        mutating(name);
        const rows = h.state[name].filter((r: any) => matches(r, where));
        for (const row of rows)
          for (const [k, v] of Object.entries(data))
            row[k] =
              v && typeof v === "object" && "increment" in v
                ? row[k] + (v as any).increment
                : v && typeof v === "object" && "decrement" in v
                  ? row[k] - (v as any).decrement
                  : v;
        return { count: rows.length };
      },
      update: async ({ where, data }: any) => {
        const found = await h.db[name].findFirst({ where });
        if (!found) throw Error("missing update " + name);
        await h.db[name].updateMany({ where, data });
        return h.db[name].findFirst({
          where: {
            businessId: found.businessId,
            id: found.id,
            ...(name === "costTargetState" ? { key: found.key } : {}),
            ...(name === "bankMovementReview"
              ? { bankTransactionId: found.bankTransactionId }
              : {}),
          },
        });
      },
      upsert: async ({ where, create, update }: any) =>
        (await h.db[name].findFirst({ where }))
          ? h.db[name].update({ where, data: update })
          : h.db[name].create({ data: create }),
      deleteMany: async ({ where }: any) => {
        mutating(name);
        const old = h.state[name].length;
        h.state[name] = h.state[name].filter((r: any) => !matches(r, where));
        return { count: old - h.state[name].length };
      },
      aggregate: async ({ where, _sum }: any) => {
        const rows = h.state[name].filter((r: any) => matches(r, where));
        return {
          _sum: Object.fromEntries(
            Object.keys(_sum).map((k) => [
              k,
              rows.reduce((s: any, r: any) => s + (r[k] ?? 0n), 0n),
            ])
          ),
        };
      },
      groupBy: async ({ by, where, _sum }: any) => {
        const groups = new Map();
        for (const row of h.state[name].filter((r: any) => matches(r, where))) {
          const key = by.map((k: string) => row[k]).join("|");
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(row);
        }
        return [...groups.values()].map((rows: any[]) => ({
          ...Object.fromEntries(by.map((k: string) => [k, rows[0][k]])),
          _sum: Object.fromEntries(
            Object.keys(_sum).map((k) => [
              k,
              rows.reduce((s: bigint, r: any) => s + (r[k] ?? 0n), 0n),
            ])
          ),
        }));
      },
    };
  }
  const lock = h.db.$queryRaw;
  h.db.$queryRaw = async (strings: any, ...values: any[]) =>
    String(strings[0]).includes("unnest")
      ? [{ n: available }]
      : lock(strings, ...values);
  const deps: any = {
    zod: { z },
    "node:crypto": crypto,
    "./revenue": rules,
    "@/lib/revenue": rules,
    "@/lib/accounting-review-contract": contract,
    "@/lib/evidence-match": evidence,
    "@/lib/document-review": review,
    "@/lib/cost-plan": costs,
    "@/lib/flexible-costs": flexible,
    "@/lib/system-admin-policy": {
      isSystemAdmin: (u: any) => policy.isSystemAdmin(u, {}),
    },
    "@/lib/revenue-service": h.service,
  };
  const wire = await loadModules("lib/accounting-wire.ts", deps);
  deps["@/lib/accounting-wire"] = wire;
  const core = await loadModules("lib/accounting-review-core.ts", deps);
  deps["@/lib/accounting-review-core"] = core;
  const data = await loadModules("lib/accounting-review-data.ts", deps);
  deps["@/lib/accounting-review-data"] = data;
  const service = await loadModules("lib/accounting-review-service.ts", deps, {
    Date: FixedDate,
  });
  const run = (fn: any) =>
    h.db.$transaction(fn, { isolationLevel: "Serializable" });
  h.state.supplier.push(
    { id: 1, businessId: 1, name: "Food", category: "FOOD", active: true },
    { id: 2, businessId: 2, name: "Other food", category: "FOOD", active: true }
  );
  h.state.bankAccount.push(
    {
      id: 1,
      businessId: 1,
      name: "Own bank",
      code: "KBANK",
      accountType: "BANK",
      active: true,
    },
    {
      id: 2,
      businessId: 2,
      name: "Other bank",
      code: "SCB",
      accountType: "BANK",
      active: true,
    }
  );
  h.state.supplierPurchase.push(
    {
      id: 1,
      businessId: 1,
      supplierId: 1,
      fiscalMonthId: 10,
      amount: 1000,
      nameOverride: null,
    },
    {
      id: 2,
      businessId: 2,
      supplierId: 2,
      fiscalMonthId: 10,
      amount: 9999,
      nameOverride: null,
    }
  );
  h.state.bankTransaction.push(
    {
      id: 1,
      businessId: 1,
      accountId: 1,
      fiscalMonthId: 10,
      date: new Date("2027-01-01T10:00:00Z"),
      deposit: 0,
      withdraw: 500,
      description: "Payment",
      note: null,
      categoryId: null,
      balanceAfter: 1000,
    },
    {
      id: 2,
      businessId: 2,
      accountId: 2,
      fiscalMonthId: 10,
      date: new Date("2027-01-01T10:00:00Z"),
      deposit: 0,
      withdraw: 9999,
      description: "Foreign",
      note: null,
      categoryId: null,
      balanceAfter: 1000,
    }
  );
  const file = (amount = 500, kind = "BILL") => {
    const id = 100 + h.state.driveFile.length;
    const f = {
      id,
      businessId: 1,
      fiscalMonthId: 10,
      kind,
      driveFileId: "drive-" + id,
      webViewLink: "https://drive.google.com/file/d/drive-" + id + "/view",
      name: "receipt-" + id + ".jpg",
      mimeType: "image/jpeg",
      refType: null,
      refId: null,
      note: evidence.writeEvidenceOcr(
        null,
        `${kind === "SLIP" ? "โอนเงินสำเร็จ" : "ใบเสร็จ Makro"}\n01/01/2027\nยอดชำระ ${amount.toFixed(2)}`
      ),
    };
    h.state.driveFile.push(f);
    return f;
  };
  const draft = async (amount = 500, kind = "BILL") => {
    const f = file(amount, kind),
      r = await run((tx: any) =>
        service.createReceiptDraft(tx, "alice", { businessId: 1, fileId: f.id })
      );
    const row = h.state.receiptDraft.find((x: any) => x.id === r.id);
    const payload = {
      ...core.decodeReceipt(row),
      relevance: "BUSINESS",
      documentDate: "2027-01-01",
      costGroup: "raw",
      purpose: "Ingredients",
    };
    await run((tx: any) =>
      service.saveReceiptDraft(
        tx,
        "alice",
        contract.saveReceiptSchema.parse({
          businessId: 1,
          id: r.id,
          expectedVersion: 1,
          expectedSourceHash: row.sourceHash,
          payload,
          ready: true,
        })
      )
    );
    return h.state.receiptDraft.find((x: any) => x.id === r.id);
  };
  const expense = async (
    row: any,
    mode = "LINK_EXISTING",
    overrides: any = {}
  ) => {
    const target = await data.readReviewCostTarget(h.db, 1, 10, "supplier", 1);
    return contract.recognizeExpenseSchema.parse({
      businessId: 1,
      id: crypto.randomUUID(),
      receiptId: row.id,
      expectedReceiptHash: row.payloadHash,
      fiscalMonthId: 10,
      mode,
      targets: [
        {
          source: "supplier",
          sourceId: 1,
          expectedHash: target.hash,
          amountSatang: row.payload.grossSatang,
        },
      ],
      confirmed: true,
      ...overrides,
    });
  };
  const group = async (rows: any[], overrides: any = {}) => {
    const bank = core.bankReviewFacts(h.state.bankTransaction[0]),
      data = {
        businessId: 1,
        id: crypto.randomUUID(),
        direction: "OUT",
        banks: [
          { bankTransactionId: 1, bankHash: bank.hash, amountSatang: "50000" },
        ],
        documents: rows.map((r) => ({
          receiptId: r.id,
          receiptHash: r.payloadHash,
          role:
            r.payload.kind === "PAYMENT_PROOF" ? "PAYMENT_PROOF" : "INVOICE",
          amountSatang: r.payload.grossSatang,
        })),
        adjustments: [],
        note: "",
        ...overrides,
      };
    return contract.evidenceGroupSchema.parse({
      ...data,
      expectedHash: service.evidenceGroupPayloadHash(data),
    });
  };
  const nativeGuard = await loadModules(
    "lib/revenue-action-server.ts",
    { ...h.moduleDeps, ...deps },
    { process: { env: { APPROVE_PASSWORD: "test-approval" } } }
  );
  const ocr = {
    calls: 0,
    text: "ใบเสร็จ Freshket\n01/01/2027\nยอดชำระ 500.00",
    onRead: null as null | (() => void),
  };
  const native = await loadModules("app/(app)/bank/review/actions.ts", {
    ...h.moduleDeps,
    ...deps,
    "@/lib/revenue-action-server": nativeGuard,
    "@/lib/accounting-review-service": service,
    "@/lib/google": {
      readEvidenceText: async () => {
        ocr.calls++;
        ocr.onRead?.();
        return ocr.text;
      },
    },
  });
  const attachments = await loadModules("app/(app)/attachments/actions.ts", {
    ...h.moduleDeps,
    ...deps,
    "@/lib/revenue-action-server": nativeGuard,
    "@/lib/accounting-review-service": service,
    "@/lib/google": {
      uploadEvidence: async () => {
        throw Error("unexpected Drive upload");
      },
    },
  });
  return {
    ...h,
    run,
    contract,
    core,
    data,
    service,
    wire,
    file,
    draft,
    expense,
    group,
    queries,
    deps,
    native,
    ocr,
    attachments,
    failNext: (name: string) => {
      fail = name;
    },
    setAvailable: (n: number) => {
      available = n;
    },
  };
}
