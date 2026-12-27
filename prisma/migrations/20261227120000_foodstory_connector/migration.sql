-- CreateTable
CREATE TABLE "FoodstoryConnection" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "sourceAccountId" TEXT NOT NULL,
    "branchRef" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "effectiveFrom" TEXT NOT NULL,
    "profileFingerprint" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "verifiedRunId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "activatedById" TEXT,
    "leaseToken" TEXT,
    "leaseStartedAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "lastReceivedAt" TIMESTAMP(3),
    "lastBookedAt" TIMESTAMP(3),
    "lastReportDate" TEXT,
    "lastErrorCode" TEXT,
    "requestKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "FoodstoryConnection_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "FoodstorySyncRun" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'FETCHING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "profileFingerprint" TEXT NOT NULL,
    "postingDate" TEXT NOT NULL,
    "reportDate" TEXT,
    "sourceFingerprint" TEXT,
    "payloadHash" TEXT,
    "payload" JSONB,
    "outcome" JSONB,
    "outcomeHash" TEXT,
    "decisions" JSONB,
    "rowsTotal" INTEGER NOT NULL DEFAULT 0,
    "rowsInserted" INTEGER NOT NULL DEFAULT 0,
    "rowsUpdated" INTEGER NOT NULL DEFAULT 0,
    "rowsUnchanged" INTEGER NOT NULL DEFAULT 0,
    "rowsSkipped" INTEGER NOT NULL DEFAULT 0,
    "rowsReview" INTEGER NOT NULL DEFAULT 0,
    "requestKey" TEXT NOT NULL,
    "leaseToken" TEXT,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,

    CONSTRAINT "FoodstorySyncRun_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "FoodstoryInvoiceLink" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "sourceAccountId" TEXT NOT NULL,
    "branchRef" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "posBillId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'TRACKED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourcePayloadHash" TEXT NOT NULL,
    "sourceData" JSONB NOT NULL,
    "projectionHash" TEXT NOT NULL,
    "materialized" JSONB NOT NULL,
    "lastRunId" TEXT NOT NULL,
    "sourcePostedAt" TIMESTAMP(3) NOT NULL,
    "manualOverride" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FoodstoryInvoiceLink_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "FoodstoryAudit" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "runId" TEXT,
    "invoiceLinkId" TEXT,
    "action" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FoodstoryAudit_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "FoodstoryConnection_businessId_status_idx" ON "FoodstoryConnection"("businessId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryConnection_businessId_profileId_key" ON "FoodstoryConnection"("businessId", "profileId");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryConnection_sourceAccountId_branchRef_key" ON "FoodstoryConnection"("sourceAccountId", "branchRef");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryConnection_businessId_requestKey_key" ON "FoodstoryConnection"("businessId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryConnection_businessId_id_sourceAccountId_branchRef_key" ON "FoodstoryConnection"("businessId", "id", "sourceAccountId", "branchRef");

-- CreateIndex
CREATE INDEX "FoodstorySyncRun_businessId_connectionId_createdAt_idx" ON "FoodstorySyncRun"("businessId", "connectionId", "createdAt");

-- CreateIndex
CREATE INDEX "FoodstorySyncRun_businessId_status_idx" ON "FoodstorySyncRun"("businessId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstorySyncRun_businessId_requestKey_key" ON "FoodstorySyncRun"("businessId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstorySyncRun_businessId_connectionId_id_key" ON "FoodstorySyncRun"("businessId", "connectionId", "id");

-- CreateIndex
CREATE INDEX "FoodstoryInvoiceLink_businessId_connectionId_state_idx" ON "FoodstoryInvoiceLink"("businessId", "connectionId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryInvoiceLink_businessId_sourceAccountId_branchRef_i_key" ON "FoodstoryInvoiceLink"("businessId", "sourceAccountId", "branchRef", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryInvoiceLink_businessId_externalKey_key" ON "FoodstoryInvoiceLink"("businessId", "externalKey");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryInvoiceLink_businessId_posBillId_key" ON "FoodstoryInvoiceLink"("businessId", "posBillId");

-- CreateIndex
CREATE UNIQUE INDEX "FoodstoryInvoiceLink_businessId_connectionId_id_key" ON "FoodstoryInvoiceLink"("businessId", "connectionId", "id");

-- CreateIndex
CREATE INDEX "FoodstoryAudit_businessId_connectionId_createdAt_idx" ON "FoodstoryAudit"("businessId", "connectionId", "createdAt");

-- AddForeignKey
ALTER TABLE "FoodstoryConnection" ADD CONSTRAINT "FoodstoryConnection_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoodstoryConnection" ADD CONSTRAINT "FoodstoryConnection_businessId_id_verifiedRunId_fkey" FOREIGN KEY ("businessId", "id", "verifiedRunId") REFERENCES "FoodstorySyncRun"("businessId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstorySyncRun" ADD CONSTRAINT "FoodstorySyncRun_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoodstorySyncRun" ADD CONSTRAINT "FoodstorySyncRun_businessId_connectionId_fkey" FOREIGN KEY ("businessId", "connectionId") REFERENCES "FoodstoryConnection"("businessId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstoryInvoiceLink" ADD CONSTRAINT "FoodstoryInvoiceLink_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoodstoryInvoiceLink" ADD CONSTRAINT "FoodstoryInvoiceLink_businessId_connectionId_sourceAccount_fkey" FOREIGN KEY ("businessId", "connectionId", "sourceAccountId", "branchRef") REFERENCES "FoodstoryConnection"("businessId", "id", "sourceAccountId", "branchRef") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstoryInvoiceLink" ADD CONSTRAINT "FoodstoryInvoiceLink_businessId_connectionId_lastRunId_fkey" FOREIGN KEY ("businessId", "connectionId", "lastRunId") REFERENCES "FoodstorySyncRun"("businessId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstoryInvoiceLink" ADD CONSTRAINT "FoodstoryInvoiceLink_businessId_posBillId_fkey" FOREIGN KEY ("businessId", "posBillId") REFERENCES "PosBill"("businessId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstoryAudit" ADD CONSTRAINT "FoodstoryAudit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoodstoryAudit" ADD CONSTRAINT "FoodstoryAudit_businessId_connectionId_fkey" FOREIGN KEY ("businessId", "connectionId") REFERENCES "FoodstoryConnection"("businessId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstoryAudit" ADD CONSTRAINT "FoodstoryAudit_businessId_connectionId_runId_fkey" FOREIGN KEY ("businessId", "connectionId", "runId") REFERENCES "FoodstorySyncRun"("businessId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FoodstoryAudit" ADD CONSTRAINT "FoodstoryAudit_businessId_connectionId_invoiceLinkId_fkey" FOREIGN KEY ("businessId", "connectionId", "invoiceLinkId") REFERENCES "FoodstoryInvoiceLink"("businessId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- New source journals only. No existing sales/bank/customer rows are changed.
ALTER TABLE "FoodstoryConnection" ADD CONSTRAINT "FoodstoryConnection_valid" CHECK ((
  "businessId" > 0 AND "id" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND "profileId" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND "sourceAccountId" ~ '^[A-Za-z0-9_.:@-]{1,180}$' AND "branchRef" ~ '^FS[A-Za-z0-9]{1,80}$'
  AND "status" IN ('PENDING','ACTIVE','PAUSED') AND "version" > 0
  AND "profileFingerprint" ~ '^[a-f0-9]{64}$' AND "payloadHash" ~ '^[a-f0-9]{64}$'
  AND "requestKey" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND "effectiveFrom" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  AND CASE WHEN "effectiveFrom" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN "effectiveFrom" = to_char("effectiveFrom"::date,'YYYY-MM-DD') AND "effectiveFrom" >= '1900-01-01' ELSE false END
  AND ("lastReportDate" IS NULL OR CASE WHEN "lastReportDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN "lastReportDate" = to_char("lastReportDate"::date,'YYYY-MM-DD') AND "lastReportDate" >= "effectiveFrom" ELSE false END)
  AND jsonb_typeof(config) = 'object' AND config->>'schemaVersion' = '1'
  AND config->>'formatVersion' IN ('1','2') AND jsonb_typeof(config->'ownershipConfirmed') = 'boolean'
  AND (("verifiedRunId" IS NULL AND "verifiedAt" IS NULL) OR ("verifiedRunId" IS NOT NULL AND "verifiedAt" IS NOT NULL))
  AND ("status" <> 'ACTIVE' OR ("verifiedRunId" IS NOT NULL AND "activatedAt" IS NOT NULL AND length("activatedById") > 0 AND config->>'ownershipConfirmed' = 'true'))
  AND (("leaseToken" IS NULL AND "leaseStartedAt" IS NULL AND "leaseUntil" IS NULL) OR ("leaseToken" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' AND "leaseStartedAt" IS NOT NULL AND "leaseUntil" > "leaseStartedAt" AND "leaseUntil" <= "leaseStartedAt" + interval '15 minutes'))
  AND length("createdById") BETWEEN 1 AND 180
  AND ("lastErrorCode" IS NULL OR "lastErrorCode" ~ '^foodstory\.[A-Za-z0-9]+$')
) IS TRUE);
ALTER TABLE "FoodstorySyncRun" ADD CONSTRAINT "FoodstorySyncRun_valid" CHECK ((
  "businessId" > 0 AND "id" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND "kind" IN ('PROBE','SYNC','RETRY') AND "status" IN ('FETCHING','PREVIEW','REVIEW','COMMITTED','MISSING','FAILED','CANCELLED')
  AND "version" > 0 AND "profileFingerprint" ~ '^[a-f0-9]{64}$'
  AND "requestKey" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND CASE WHEN "postingDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN "postingDate" = to_char("postingDate"::date,'YYYY-MM-DD') AND "postingDate" >= '1900-01-01' ELSE false END
  AND ("reportDate" IS NULL OR CASE WHEN "reportDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN "reportDate" = to_char("reportDate"::date,'YYYY-MM-DD') AND "reportDate" >= '1900-01-01' AND "reportDate" <= "postingDate" ELSE false END)
  AND ("sourceFingerprint" IS NULL OR "sourceFingerprint" ~ '^[a-f0-9]{64}$') AND ("payloadHash" IS NULL OR "payloadHash" ~ '^[a-f0-9]{64}$')
  AND ((outcome IS NULL AND "outcomeHash" IS NULL) OR (jsonb_typeof(outcome) = 'object' AND outcome->>'schemaVersion' = '1' AND jsonb_typeof(outcome->'rows') = 'array' AND jsonb_array_length(outcome->'rows') = "rowsTotal" AND "outcomeHash" ~ '^[a-f0-9]{64}$'))
  AND ("status" <> 'COMMITTED' OR outcome IS NOT NULL)
  AND ("leaseToken" IS NULL OR "leaseToken" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
  AND ("errorCode" IS NULL OR "errorCode" ~ '^foodstory\.[A-Za-z0-9]+$')
  AND "rowsTotal" BETWEEN 0 AND 50000 AND "rowsInserted" >= 0 AND "rowsUpdated" >= 0 AND "rowsUnchanged" >= 0 AND "rowsSkipped" >= 0 AND "rowsReview" >= 0
  AND "rowsInserted" + "rowsUpdated" + "rowsUnchanged" + "rowsSkipped" + "rowsReview" <= "rowsTotal"
  AND ("status" <> 'COMMITTED' OR ("rowsReview" = 0 AND "rowsInserted" + "rowsUpdated" + "rowsUnchanged" + "rowsSkipped" = "rowsTotal"))
  AND ("status" = 'FETCHING' OR "finishedAt" IS NOT NULL)
  AND ("status" NOT IN ('PREVIEW','REVIEW','COMMITTED') OR ("reportDate" IS NOT NULL AND "sourceFingerprint" IS NOT NULL AND "payloadHash" IS NOT NULL AND jsonb_typeof(payload) = 'object' AND payload->>'schemaVersion' = '1'))
  AND (decisions IS NULL OR jsonb_typeof(decisions) = 'array') AND length("createdById") BETWEEN 1 AND 180
) IS TRUE);
ALTER TABLE "FoodstoryInvoiceLink" ADD CONSTRAINT "FoodstoryInvoiceLink_valid" CHECK ((
  "businessId" > 0 AND "id" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND "state" IN ('TRACKED','OWNER_DELETED') AND "version" > 0
  AND "sourcePayloadHash" ~ '^[a-f0-9]{64}$' AND "externalKey" ~ '^[a-f0-9]{64}$' AND "projectionHash" ~ '^[a-f0-9]{64}$'
  AND length("invoiceId") BETWEEN 1 AND 180 AND length("receiptNumber") <= 4000
  AND jsonb_typeof("sourceData") = 'object' AND jsonb_typeof(materialized) = 'object'
  AND (("state" = 'TRACKED' AND "posBillId" IS NOT NULL) OR ("state" = 'OWNER_DELETED' AND "posBillId" IS NULL AND "manualOverride"))
) IS TRUE);
ALTER TABLE "FoodstoryAudit" ADD CONSTRAINT "FoodstoryAudit_valid" CHECK ((
  "businessId" > 0 AND "id" ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND "action" IN ('CONNECTION_CREATED','PROBE_STARTED','PROBE_FINISHED','ACTIVATED','PAUSED','RUN_STARTED','RUN_PREVIEW','RUN_REVIEW','RUN_COMMIT','RUN_FAILED','INVOICE_CLAIM','INVOICE_INSERT','INVOICE_UPDATE','OWNER_DELETE','MANUAL_OVERRIDE','REVIEW_DECISION')
  AND jsonb_typeof(details) = 'object' AND "payloadHash" ~ '^[a-f0-9]{64}$' AND length("actorId") BETWEEN 1 AND 180
) IS TRUE);

