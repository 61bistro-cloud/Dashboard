import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { dateInput, satang } from "@/lib/revenue";
import { moneyDecimal } from "@/lib/financial-health";
import type { StatementImportBatch } from "@prisma/client";

export const STATEMENT_MANIFEST_VERSION = 1;
export const STATEMENT_MAX_ROWS = 10_000;
export const STATEMENT_ERROR_CODES = [
  "statement.errInput",
  "statement.errStored",
  "statement.errAccess",
  "statement.errScope",
  "statement.errMonth",
  "statement.errRows",
  "statement.errExpired",
  "statement.errRequest",
  "statement.errOpening",
  "statement.errStaleOpening",
  "statement.errLimit",
  "statement.errClosed",
] as const;
const money = (signed = false) =>
  z.union([z.string(), z.number()]).transform((value, ctx) => {
    try {
      const text = String(value).trim(),
        negative = signed && text.startsWith("-");
      const n = satang(negative ? text.slice(1) : text);
      return moneyDecimal(negative ? -n : n);
    } catch {
      ctx.addIssue({ code: "custom", message: "statement.errInput" });
      return z.NEVER;
    }
  });
const time = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const sourceRow = z
  .object({
    idx: z
      .number()
      .int()
      .min(0)
      .max(STATEMENT_MAX_ROWS - 1),
    date: dateInput,
    time,
    description: z.string().max(4000),
    deposit: money(),
    withdraw: money(),
    balance: money(true).nullable(),
    channel: z.string().max(1000).nullable(),
  })
  .strict()
  .refine(
    (r) => !(Number(r.deposit) > 0 && Number(r.withdraw) > 0),
    "statement.errRows"
  );
export const statementSourceRowSchema = sourceRow;
export const statementManifestSchema = z
  .object({
    schemaVersion: z.literal(STATEMENT_MANIFEST_VERSION),
    calendarMonth: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),
    rows: z.array(sourceRow).min(1).max(STATEMENT_MAX_ROWS),
    openingBalance: money(true).nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.rows.some(
        (r, index) =>
          r.idx !== index || !r.date.startsWith(v.calendarMonth + "-")
      )
    )
      ctx.addIssue({ code: "custom", message: "statement.errRows" });
  });
export type StatementManifest = z.output<typeof statementManifestSchema>;
export type StatementManifestInput = z.input<typeof statementManifestSchema>;
export const prepareStatementSchema = z
  .object({
    businessId: z.number().int().positive(),
    accountId: z.number().int().positive(),
    fiscalMonthId: z.number().int().positive(),
    bank: z.enum(["KBANK", "SCB", "BAY", "KTB", "BBL"]),
    fileName: z.string().min(1).max(240),
    fileHash: z.string().regex(/^[a-f0-9]{64}$/),
    fileBytes: z
      .number()
      .int()
      .min(1)
      .max(20 * 1024 * 1024),
    manifest: statementManifestSchema,
  })
  .strict();
const selectedRow = z
  .object({
    idx: z
      .number()
      .int()
      .min(0)
      .max(STATEMENT_MAX_ROWS - 1),
    date: dateInput,
    time: time.optional().default(null),
    description: z.string().trim().min(1).max(1000),
    deposit: money(),
    withdraw: money(),
    balance: money(true).nullable(),
    channel: z.string().max(500).nullable().optional().default(null),
    note: z.string().max(500).optional().default(""),
    categoryId: z.number().int().positive().nullable(),
  })
  .strict();
export const statementSelectedRowSchema = selectedRow;
export const commitStatementSchema = z
  .object({
    businessId: z.number().int().positive(),
    batchId: z.string().uuid(),
    accountId: z.number().int().positive(),
    fiscalMonthId: z.number().int().positive(),
    setOpening: z.boolean(),
    openingConfirmed: z.boolean(),
    openingBalance: money(true).nullable(),
    rows: z.array(selectedRow).min(1).max(STATEMENT_MAX_ROWS),
  })
  .strict()
  .refine((v) => !v.setOpening || v.openingConfirmed, "statement.errOpening");
export type StatementCommit = z.output<typeof commitStatementSchema>;
export const statementHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const statementFileHash = (value: ArrayBuffer) =>
  createHash("sha256").update(new Uint8Array(value)).digest("hex");
export function statementManifestHash(
  businessId: number,
  accountId: number,
  monthId: number,
  bank: string,
  manifest: StatementManifest,
  fileHash: string
) {
  return statementHash({
    type: "statement-manifest-v1",
    businessId,
    accountId,
    monthId,
    bank,
    fileHash,
    manifest,
  });
}
export function statementSourceKey(
  businessId: number,
  accountId: number,
  monthId: number,
  fileHash: string,
  sourceIndex: number
) {
  return statementHash({
    type: "statement-source-row-v1",
    businessId,
    accountId,
    monthId,
    fileHash,
    sourceIndex,
  });
}
export function statementAccountFingerprint(account: {
  id: number;
  code: string;
  name: string;
  accountType: string;
  active: boolean;
}) {
  return statementHash({
    type: "statement-account-v1",
    id: account.id,
    code: account.code,
    name: account.name,
    accountType: account.accountType,
    active: account.active,
  });
}
export function statementOpeningFingerprint(
  row: { id: number; amount: number } | null
) {
  return statementHash({
    type: "statement-opening-v1",
    id: row?.id ?? null,
    amount: row === null ? null : money(true).parse(row.amount),
  });
}
export function decodeStatementBatch(row: StatementImportBatch) {
  const result = statementManifestSchema.safeParse(row.manifest);
  const account = z
    .object({
      id: z.number().int().positive(),
      code: z.string(),
      name: z.string(),
      accountType: z.string(),
      active: z.boolean(),
    })
    .strict()
    .safeParse(row.accountSnapshot);
  if (
    !result.success ||
    !account.success ||
    row.parserVersion !== STATEMENT_MANIFEST_VERSION ||
    row.totalRows !== result.data.rows.length ||
    account.data.id !== row.accountId ||
    row.accountFingerprint !== statementAccountFingerprint(account.data) ||
    row.manifestHash !==
      statementManifestHash(
        row.businessId,
        row.accountId,
        row.fiscalMonthId,
        row.bank,
        result.data,
        row.fileHash
      ) ||
    !["DRAFT", "COMMITTED"].includes(row.status)
  )
    throw Error("statement.errStored");
  return { manifest: result.data, account: account.data };
}
/** Dates/descriptions remain editable, with original values preserved. Money, time and channel stay tied to the parsed file. */
export function validateStatementSelection(
  manifest: StatementManifest,
  data: StatementCommit
) {
  const seen = new Set<number>();
  const rows = [...data.rows]
    .sort((a, b) => a.idx - b.idx)
    .map((row) => {
      if (seen.has(row.idx)) throw Error("statement.errRows");
      seen.add(row.idx);
      const original = manifest.rows[row.idx];
      if (!row.date.startsWith(manifest.calendarMonth + "-"))
        throw Error("statement.errMonth");
      if (
        !original ||
        row.time !== original.time ||
        row.deposit !== original.deposit ||
        row.withdraw !== original.withdraw ||
        row.balance !== original.balance ||
        (row.channel ?? "") !== (original.channel ?? "").slice(0, 500) ||
        (Number(row.deposit) === 0 && Number(row.withdraw) === 0)
      )
        throw Error("statement.errRows");
      return {
        ...row,
        original,
        adjusted:
          row.date !== original.date ||
          row.description !== original.description,
      };
    });
  if (
    data.setOpening &&
    (manifest.openingBalance === null ||
      data.openingBalance !== manifest.openingBalance)
  )
    throw Error("statement.errOpening");
  return {
    rows,
    commitHash: statementHash({
      type: "statement-commit-v1",
      businessId: data.businessId,
      batchId: data.batchId,
      accountId: data.accountId,
      fiscalMonthId: data.fiscalMonthId,
      setOpening: data.setOpening,
      openingBalance: data.setOpening ? data.openingBalance : null,
      rows: rows.map(({ original, adjusted, ...r }) => r),
    }),
  };
}

// Preserve the existing bank import's balance-primary fingerprint semantics.
const r2 = (n: number) => Math.round(n * 100) / 100;
const balanceKey = (d: string, dep: number, wd: number, bal: number) =>
  `${d}|${r2(dep)}|${r2(wd)}|b${r2(bal)}`;
const descriptionKey = (d: string, dep: number, wd: number, desc: string) =>
  `${d}|${r2(dep)}|${r2(wd)}|d${(desc || "").trim().slice(0, 60)}`;
export type StatementSeen = {
  bal: Set<string>;
  descAll: Set<string>;
  descNoBal: Set<string>;
};
type SeenRow = {
  date: string;
  time: string | null;
  deposit: string | number;
  withdraw: string | number;
  balance: string | number | null;
  description: string;
};
export const newStatementSeen = (): StatementSeen => ({
  bal: new Set(),
  descAll: new Set(),
  descNoBal: new Set(),
});
export function rememberStatementRow(s: StatementSeen, row: SeenRow) {
  const d = `${row.date}T${row.time ?? "00:00"}`,
    dep = Number(row.deposit),
    wd = Number(row.withdraw);
  s.descAll.add(descriptionKey(d, dep, wd, row.description));
  if (row.balance !== null)
    s.bal.add(balanceKey(d, dep, wd, Number(row.balance)));
  else s.descNoBal.add(descriptionKey(d, dep, wd, row.description));
}
export function isDuplicateStatementRow(s: StatementSeen, row: SeenRow) {
  const d = `${row.date}T${row.time ?? "00:00"}`,
    dep = Number(row.deposit),
    wd = Number(row.withdraw),
    desc = descriptionKey(d, dep, wd, row.description);
  return row.balance !== null
    ? s.bal.has(balanceKey(d, dep, wd, Number(row.balance))) ||
        s.descNoBal.has(desc)
    : s.descAll.has(desc);
}
