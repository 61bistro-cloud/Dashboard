import * as crypto from "node:crypto";
import * as options from "../../lib/bank-account-options.ts";
import * as evidence from "../../lib/evidence-match.ts";
import * as evidenceCategory from "../../lib/evidence-category.ts";
import * as payroll from "../../lib/payroll-revision.ts";
import * as flexible from "../../lib/flexible-costs.ts";
import { financeHarness } from "./finance-db.mts";
import { loadModules } from "./modules.mts";

export function statementFixture(bank: "KTB" | "BAY") {
  const config =
    bank === "KTB"
      ? {
          credits: 149,
          debits: 88,
          credit: 10025,
          debit: 5005,
          funding: 500000,
          opening: 10000000,
        }
      : {
          credits: 39,
          debits: 54,
          credit: 15050,
          debit: 7040,
          funding: 700000,
          opening: 20000000,
        };
  const rows: any[] = [];
  let balance = config.opening;
  function add(
    deposit: number,
    withdraw: number,
    index: number,
    label: string
  ) {
    balance += deposit - withdraw;
    rows.push({
      date: `2026-12-${String(bank === "BAY" && deposit ? 8 : 1 + (index % 7)).padStart(2, "0")}`,
      time: `${String(9 + Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}`,
      description: `Fixture ${bank} ${label} ${index}`,
      deposit: deposit / 100,
      withdraw: withdraw / 100,
      balance: balance / 100,
      channel: "FIXTURE",
    });
  }
  add(config.funding, 0, 0, "owner funding");
  for (let i = 1; i < config.credits; i++)
    add(config.credit, 0, i, "sales receipt");
  for (let i = 0; i < config.debits; i++)
    add(0, config.debit, config.credits + i, "purchase");
  rows.sort((a, b) =>
    (a.date + "T" + a.time).localeCompare(b.date + "T" + b.time)
  );
  balance = config.opening;
  for (const row of rows) {
    balance += Math.round(row.deposit * 100) - Math.round(row.withdraw * 100);
    row.balance = balance / 100;
  }
  return {
    bank,
    rows,
    openingBalance: config.opening / 100,
    closingBalance: balance / 100,
    depositSatang: config.funding + (config.credits - 1) * config.credit,
    withdrawSatang: config.debits * config.debit,
    salesSatang: (config.credits - 1) * config.credit,
  };
}
const matches = (row: any, where: any = {}): boolean =>
  Object.entries(where).every(([key, value]: any) => {
    if (key === "OR") return value.some((w: any) => matches(row, w));
    if (key === "AND") return value.every((w: any) => matches(row, w));
    if (
      !(key in row) &&
      key.includes("_") &&
      value &&
      typeof value === "object"
    )
      return matches(row, value);
    if (value === null) return row[key] == null;
    if (value && typeof value === "object" && !(value instanceof Date))
      return Object.entries(value).every(([op, v]: any) =>
        op === "in"
          ? v.includes(row[key])
          : op === "not"
            ? row[key] !== v
            : op === "lte"
              ? row[key] <= v
              : op === "gte"
                ? row[key] >= v
                : op === "lt"
                  ? row[key] < v
                  : op === "gt"
                    ? row[key] > v
                    : op === "contains"
                      ? String(row[key] ?? "").includes(v)
                      : false
      );
    return row[key] === value;
  });
export async function bankWorkflowHarness() {
  const h = await financeHarness(),
    control = {
      failOpening: false,
      ocrCalls: 0,
      ocrText: "",
      afterOcr: () => {},
      parseCalls: 0,
    };
  for (const name of ["accountOpening", "transactionCategory"]) {
    h.state[name] = [];
    const model: any = {};
    model.findMany = async ({ where = {} }: any = {}) =>
      h.state[name]
        .filter((r: any) => matches(r, where))
        .map((r: any) => ({ ...r }));
    model.findFirst = async (q: any) => (await model.findMany(q))[0] ?? null;
    model.findUnique = model.findFirst;
    model.count = async (q: any) => (await model.findMany(q)).length;
    model.create = async ({ data }: any) => {
      const row = { id: h.state[name].length + 1, ...data };
      h.state[name].push(row);
      return { ...row };
    };
    model.update = async ({ where, data }: any) => {
      const row = h.state[name].find((r: any) => matches(r, where));
      if (!row) throw Error("Missing fixture row");
      Object.assign(row, data);
      return { ...row };
    };
    model.upsert = async ({ where, create, update }: any) => {
      if (control.failOpening && name === "accountOpening")
        throw Error("Injected opening persistence failure");
      return (await model.findFirst({ where }))
        ? model.update({ where, data: update })
        : model.create({ data: create });
    };
    model.deleteMany = async ({ where }: any) => {
      const old = h.state[name].length;
      h.state[name] = h.state[name].filter((r: any) => !matches(r, where));
      return { count: old - h.state[name].length };
    };
    h.db[name] = model;
  }
  for (const [name, model] of Object.entries(h.db) as [string, any][]) {
    if (!h.state[name] || name === "links") continue;
    if (model.create) {
      const create = model.create;
      model.create = ({ data }: any) =>
        create({
          data: {
            id:
              Math.max(
                0,
                ...h.state[name].map((r: any) =>
                  typeof r.id === "number" ? r.id : 0
                )
              ) + 1,
            ...data,
          },
        });
    }
    model.createMany = async ({ data }: any) => {
      for (const row of data) await model.create({ data: row });
      return { count: data.length };
    };
    model.updateMany = async ({ where, data }: any) => {
      const rows = h.state[name].filter((r: any) => matches(r, where));
      for (const row of rows)
        await model.update({
          where: {
            id: row.id,
            ...("businessId" in row ? { businessId: row.businessId } : {}),
          },
          data,
        });
      return { count: rows.length };
    };
  }
  const bankFind = h.db.bankTransaction.findMany;
  h.db.bankTransaction.findMany = async (q: any = {}) =>
    (await bankFind(q)).map((r: any) => ({
      ...r,
      ...(q.include?.category
        ? {
            category:
              h.state.transactionCategory.find(
                (c: any) =>
                  c.id === r.categoryId && c.businessId === r.businessId
              ) ?? null,
          }
        : {}),
      ...(q.include?.account
        ? {
            account: h.state.bankAccount.find(
              (a: any) => a.id === r.accountId && a.businessId === r.businessId
            ),
          }
        : {}),
    }));
  h.state.bankAccount.push(
    {
      id: 10,
      businessId: 1,
      name: "Fixture bank A",
      code: "KTB",
      accountType: "BANK",
      active: true,
    },
    {
      id: 20,
      businessId: 2,
      name: "Fixture bank B",
      code: "KRUNGSRI",
      accountType: "BANK",
      active: true,
    }
  );
  for (const bid of [1, 2])
    h.state.transactionCategory.push(
      {
        id: bid * 100 + 1,
        businessId: bid,
        name: "Fixture owner funding",
        kind: "TRANSFER",
        posChannel: null,
        active: true,
      },
      {
        id: bid * 100 + 2,
        businessId: bid,
        name: "Fixture sales collection",
        kind: bid === 1 ? "TRANSFER" : "INCOME",
        posChannel: bid === 1 ? "CASH" : null,
        active: true,
      },
      {
        id: bid * 100 + 3,
        businessId: bid,
        name: "Fixture materials",
        kind: "EXPENSE",
        posChannel: null,
        active: true,
      }
    );
  const deps: any = {
    ...h.moduleDeps,
    "@/lib/bank-account-options": options,
    "@/lib/bank-revenue-deletion": h.deletion,
    "./cost-plan": h.moduleDeps["@/lib/cost-plan"],
    "./payroll-revision": payroll,
    "./flexible-costs": flexible,
    "@/lib/evidence-match": evidence,
    "@/lib/evidence-category": evidenceCategory,
    "@/lib/google": {
      readEvidenceText: async () => {
        control.ocrCalls++;
        control.afterOcr();
        return control.ocrText;
      },
      uploadEvidence: async () => {
        throw Error("No live provider in isolated workflow");
      },
    },
    "@/lib/kbank-parser": {
      suggestCategoryName: () => null,
      parseKbankPdf: async (bytes: ArrayBuffer, password: string) => {
        control.parseCalls++;
        const bank = Buffer.from(bytes).toString().includes("BAY")
          ? "BAY"
          : "KTB";
        if (password !== "fixture-unlock")
          return {
            ok: false,
            password: password ? "wrong" : "missing",
            message: "Fixture PDF password",
            rawText: [],
          };
        return {
          ok: true,
          ...statementFixture(bank),
          rawText: [
            "Synthetic parser boundary; actual bank PDFs verified independently",
          ],
        };
      },
    },
  };
  const bank = await loadModules("app/(app)/bank/actions.ts", deps, {
    process: { env: { APPROVE_PASSWORD: "test-approval" } },
  });
  const proof = await loadModules("app/(app)/bank/evidence/actions.ts", deps);
  const attachments = await loadModules(
    "app/(app)/attachments/actions.ts",
    deps
  );
  const costs = await loadModules("lib/manual-cost-data.ts", deps);
  deps["@/lib/manual-cost-data"] = costs;
  const costActions = await loadModules(
    "app/(app)/cost-setup/manual-actions.ts",
    deps
  );
  const calc = await loadModules("lib/bank-calc.ts", {
    ...deps,
    "./pos-channel": await import("../../lib/pos-channel.ts"),
    "./transaction-remark": await import("../../lib/transaction-remark.ts"),
    "./transaction-remark-server": {
      transactionRemarkVersion: (note: string) =>
        crypto
          .createHash("sha256")
          .update(note ?? "")
          .digest("hex"),
    },
  });
  function select(bid: number, role = "OWNER") {
    h.selectBusiness(bid);
    h.actor(bid === 1 ? "alice" : "bob", role);
    h.context.actor = bid === 1 ? "alice" : "bob";
    h.context.role = role;
  }
  function form(bankName: "KTB" | "BAY", password = "fixture-unlock") {
    const f = new FormData();
    f.set(
      "file",
      new File([`synthetic:${bankName}`], `Fixture ${bankName}.pdf`, {
        type: "application/pdf",
      })
    );
    f.set("password", password);
    f.set("accountId", bankName === "KTB" ? "10" : "20");
    f.set("fiscalMonthId", "9");
    return f;
  }
  function imported(bankName: "KTB" | "BAY", extra: any = {}) {
    const bid = bankName === "KTB" ? 1 : 2,
      fixture = statementFixture(bankName);
    return {
      fiscalMonthId: 9,
      accountId: bid * 10,
      setOpening: true,
      openingBalance: fixture.openingBalance,
      rows: fixture.rows.map((r) => ({
        ...r,
        note: "Synthetic integration fixture",
        categoryId:
          bid * 100 +
          (r.withdraw ? 3 : r.description.includes("funding") ? 1 : 2),
      })),
      ...extra,
    };
  }
  async function prepared(bankName: "KTB" | "BAY", extra: any = {}) {
    const preview = await bank.parseStatementPdf(form(bankName));
    if (!preview.ok) throw Error(preview.message);
    return imported(bankName, {
      openingRevision: preview.openingRevision,
      ...extra,
    });
  }
  return {
    ...h,
    control,
    deps,
    bank,
    proof,
    attachments,
    costs,
    costActions,
    calc,
    selectActor: select,
    form,
    imported,
    prepared,
  };
}
