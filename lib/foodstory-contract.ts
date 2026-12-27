import { z } from "zod";
// Safe form contracts only. No SDK, server profiles, credentials or database import.
const id = z.string().toLowerCase().uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const foodstoryCalendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      s >= "1900-01-01" &&
      s <= "9999-12-31" &&
      Number.isFinite(Date.parse(s + "T00:00:00Z")) &&
      new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s
  );
const scope = {
  businessId: z.number().int().positive(),
  connectionId: id,
  expectedVersion: z.number().int().positive(),
};
export const createFoodstorySchema = z
  .object({
    businessId: scope.businessId,
    profileId: id,
    effectiveFrom: foodstoryCalendarDate,
    formatVersion: z.union([z.literal(1), z.literal(2)]),
    requestKey: id,
  })
  .strict();
export const startFoodstorySchema = z
  .object({
    ...scope,
    postingDate: foodstoryCalendarDate,
    reportDate: foodstoryCalendarDate,
    requestKey: id,
  })
  .strict()
  .refine((v) => v.reportDate <= v.postingDate);
export const activateFoodstorySchema = z
  .object({
    ...scope,
    verifiedRunId: id,
    expectedRunVersion: z.number().int().positive(),
    expectedPayloadHash: hash,
    expectedDecisionsHash: hash,
    ownershipConfirmed: z.literal(true),
  })
  .strict();
export const pauseFoodstorySchema = z.object(scope).strict();
export const foodstoryReviewEntrySchema = z
  .object({
    externalKey: hash,
    sourcePayloadHash: hash,
    resolution: z.enum(["CLAIM", "NEW", "ACCEPT_SOURCE"]),
    posBillId: z.string().min(1).max(250).optional(),
    expectedProjectionHash: hash.optional(),
    overlapFingerprint: hash.optional(),
    refundNetSatang: z
      .string()
      .regex(/^(?:0|-?[1-9]\d{0,11})$/)
      .optional(),
  })
  .strict()
  .transform((v) => ({
    externalKey: v.externalKey,
    sourcePayloadHash: v.sourcePayloadHash,
    resolution: v.resolution,
    ...(v.posBillId !== undefined ? { posBillId: v.posBillId } : {}),
    ...(v.expectedProjectionHash !== undefined
      ? { expectedProjectionHash: v.expectedProjectionHash }
      : {}),
    ...(v.overlapFingerprint !== undefined
      ? { overlapFingerprint: v.overlapFingerprint }
      : {}),
    ...(v.refundNetSatang !== undefined
      ? { refundNetSatang: v.refundNetSatang }
      : {}),
  }));
export const reviewFoodstorySchema = z
  .object({
    ...scope,
    runId: id,
    expectedRunVersion: z.number().int().positive(),
    expectedPayloadHash: hash,
    decisions: z.array(foodstoryReviewEntrySchema).max(5000),
    confirm: z.literal(true),
  })
  .strict();
export type FoodstoryConnectionSummary = {
  id: string;
  branchRef: string;
  branchName: string | null;
  status: "PENDING" | "ACTIVE" | "PAUSED";
  version: number;
  effectiveFrom: string;
  verifiedRunId: string | null;
  verifiedAt: string | null;
  lastReceivedAt: string | null;
  lastBookedAt: string | null;
  lastReportDate: string | null;
  lastErrorCode: string | null;
  busy: boolean;
  profileAvailable: boolean;
  activationApproved: boolean;
};
export type FoodstoryRunSummary = {
  id: string;
  connectionId: string;
  kind: string;
  status: string;
  version: number;
  postingDate: string;
  reportDate: string | null;
  payloadHash: string | null;
  rowsTotal: number;
  rowsInserted: number;
  rowsUpdated: number;
  rowsUnchanged: number;
  rowsSkipped: number;
  rowsReview: number;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
};
export type FoodstoryPreviewRow = {
  recordedNetSatang?: string | null;
  externalKey: string;
  sourcePayloadHash: string;
  invoiceId: string;
  receiptNumber: string;
  businessDate: string;
  netSatang: string | null;
  operation: string;
  reason: string | null;
  posBillId: string | null;
  expectedProjectionHash: string | null;
  overlapFingerprint: string;
  candidates: {
    id: string;
    hash: string;
    netSatang: string;
    businessDate: string;
  }[];
  candidatesTotal: number;
};
export type FoodstorySettings = {
  available: boolean;
  enabled: boolean;
  configurationError: boolean;
  profiles: { id: string; branchRef: string; connected: boolean }[];
  connections: FoodstoryConnectionSummary[];
  runs: FoodstoryRunSummary[];
};
export type FoodstoryPreview = {
  connection: FoodstoryConnectionSummary;
  run: FoodstoryRunSummary;
  rows: FoodstoryPreviewRow[];
  totalRows: number;
  page: number;
  pageSize: number;
  decisions: z.output<typeof reviewFoodstorySchema>["decisions"];
  decisionsHash: string;
};
export const FOODSTORY_ERRORS = [
  "Access",
  "Approval",
  "Busy",
  "Candidate",
  "Configuration",
  "ConfigurationChanged",
  "Connection",
  "Disabled",
  "Exists",
  "Future",
  "Input",
  "Limit",
  "Payload",
  "Request",
  "Review",
  "Scope",
  "Source",
  "SourceRemoved",
  "Stale",
  "Verify",
  "Closed",
  "Month",
  "Expired",
  "Paused",
  "Missing",
  "MissingCatalog",
  "Refund",
  "TrackedSale",
  "AutomaticOverlap",
  "Date",
  "Csv",
  "Currency",
  "Duplicate",
  "DuplicateFile",
  "Encoding",
  "Header",
  "Identity",
  "MissingFile",
  "Money",
  "Quantity",
  "Reference",
  "Size",
  "Status",
  "Totals",
  "TransportAuth",
  "TransportChanged",
  "TransportDisabled",
  "TransportHostKey",
  "TransportMissing",
  "TransportScope",
  "TransportSize",
  "TransportTimeout",
  "TransportUnavailable",
].map((code) => "foodstory.err" + code);
export const foodstoryOutcomeSchema = z
  .object({
    schemaVersion: z.literal(1),
    rows: z
      .array(
        z
          .object({
            externalKey: hash,
            sourcePayloadHash: hash,
            operation: z.enum([
              "INSERT",
              "CLAIM",
              "UPDATE",
              "UNCHANGED",
              "SKIP",
            ]),
            reason: z.enum(["BEFORE_START", "OWNER_DELETED"]).nullable(),
            posBillId: z.string().min(1).max(250).nullable(),
            netSatang: z
              .string()
              .regex(/^(?:0|-?[1-9]\d{0,11})$/)
              .nullable(),
          })
          .strict()
      )
      .max(50000),
  })
  .strict();
