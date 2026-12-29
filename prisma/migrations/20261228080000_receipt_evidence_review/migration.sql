-- CreateTable
CREATE TABLE "BankMovementReview" (
    "businessId" INTEGER NOT NULL,
    "bankTransactionId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "kind" TEXT NOT NULL,
    "remark" TEXT NOT NULL,
    "bankHash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT NOT NULL,

    CONSTRAINT "BankMovementReview_pkey" PRIMARY KEY ("businessId","bankTransactionId")
);

-- CreateTable
CREATE TABLE "ReceiptDraft" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "fileId" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT NOT NULL,

    CONSTRAINT "ReceiptDraft_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "EvidenceMatchGroup" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "direction" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,

    CONSTRAINT "EvidenceMatchGroup_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "EvidenceBankAllocation" (
    "businessId" INTEGER NOT NULL,
    "groupId" TEXT NOT NULL,
    "bankTransactionId" INTEGER NOT NULL,
    "bankHash" TEXT NOT NULL,
    "amountSatang" BIGINT NOT NULL,

    CONSTRAINT "EvidenceBankAllocation_pkey" PRIMARY KEY ("businessId","groupId","bankTransactionId")
);

-- CreateTable
CREATE TABLE "EvidenceDocumentAllocation" (
    "businessId" INTEGER NOT NULL,
    "groupId" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "receiptHash" TEXT NOT NULL,
    "amountSatang" BIGINT NOT NULL,

    CONSTRAINT "EvidenceDocumentAllocation_pkey" PRIMARY KEY ("businessId","groupId","receiptId")
);

-- CreateTable
CREATE TABLE "CostTargetState" (
    "businessId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" INTEGER NOT NULL,
    "fiscalMonthId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "projectionHash" TEXT NOT NULL,
    "totalSatang" BIGINT NOT NULL,
    "allocatedSatang" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostTargetState_pkey" PRIMARY KEY ("businessId","key")
);

-- CreateTable
CREATE TABLE "ExpenseRecognition" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "activeReceiptId" TEXT,
    "fiscalMonthId" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "mode" TEXT NOT NULL,
    "sourceKey" TEXT,
    "contentKey" TEXT,
    "documentKey" TEXT,
    "requestHash" TEXT NOT NULL,
    "receiptHash" TEXT NOT NULL,
    "amountSatang" BIGINT NOT NULL,
    "allocations" JSONB NOT NULL,
    "outcome" JSONB NOT NULL,
    "outcomeHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,

    CONSTRAINT "ExpenseRecognition_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "AccountingReviewAudit" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountingReviewAudit_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "ReceiptDraft_businessId_status_createdAt_idx" ON "ReceiptDraft"("businessId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReceiptDraft_businessId_fileId_key" ON "ReceiptDraft"("businessId", "fileId");

-- CreateIndex
CREATE INDEX "EvidenceMatchGroup_businessId_status_createdAt_idx" ON "EvidenceMatchGroup"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "EvidenceBankAllocation_businessId_bankTransactionId_idx" ON "EvidenceBankAllocation"("businessId", "bankTransactionId");

-- CreateIndex
CREATE INDEX "EvidenceDocumentAllocation_businessId_receiptId_idx" ON "EvidenceDocumentAllocation"("businessId", "receiptId");

-- CreateIndex
CREATE UNIQUE INDEX "CostTargetState_businessId_source_sourceId_fiscalMonthId_key" ON "CostTargetState"("businessId", "source", "sourceId", "fiscalMonthId");

-- CreateIndex
CREATE INDEX "ExpenseRecognition_businessId_fiscalMonthId_status_idx" ON "ExpenseRecognition"("businessId", "fiscalMonthId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseRecognition_businessId_activeReceiptId_key" ON "ExpenseRecognition"("businessId", "activeReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseRecognition_businessId_sourceKey_key" ON "ExpenseRecognition"("businessId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseRecognition_businessId_documentKey_key" ON "ExpenseRecognition"("businessId", "documentKey");

-- CreateIndex
CREATE INDEX "AccountingReviewAudit_businessId_targetId_createdAt_idx" ON "AccountingReviewAudit"("businessId", "targetId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DriveFile_businessId_id_key" ON "DriveFile"("businessId", "id");

CREATE UNIQUE INDEX "ExpenseRecognition_businessId_contentKey_key" ON "ExpenseRecognition"("businessId", "contentKey");

-- AddForeignKey
ALTER TABLE "BankMovementReview" ADD CONSTRAINT "BankMovementReview_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankMovementReview" ADD CONSTRAINT "BankMovementReview_businessId_bankTransactionId_fkey" FOREIGN KEY ("businessId", "bankTransactionId") REFERENCES "BankTransaction"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptDraft" ADD CONSTRAINT "ReceiptDraft_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptDraft" ADD CONSTRAINT "ReceiptDraft_businessId_fileId_fkey" FOREIGN KEY ("businessId", "fileId") REFERENCES "DriveFile"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceMatchGroup" ADD CONSTRAINT "EvidenceMatchGroup_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceBankAllocation" ADD CONSTRAINT "EvidenceBankAllocation_businessId_groupId_fkey" FOREIGN KEY ("businessId", "groupId") REFERENCES "EvidenceMatchGroup"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceBankAllocation" ADD CONSTRAINT "EvidenceBankAllocation_businessId_bankTransactionId_fkey" FOREIGN KEY ("businessId", "bankTransactionId") REFERENCES "BankTransaction"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceDocumentAllocation" ADD CONSTRAINT "EvidenceDocumentAllocation_businessId_groupId_fkey" FOREIGN KEY ("businessId", "groupId") REFERENCES "EvidenceMatchGroup"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceDocumentAllocation" ADD CONSTRAINT "EvidenceDocumentAllocation_businessId_receiptId_fkey" FOREIGN KEY ("businessId", "receiptId") REFERENCES "ReceiptDraft"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostTargetState" ADD CONSTRAINT "CostTargetState_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostTargetState" ADD CONSTRAINT "CostTargetState_fiscalMonthId_fkey" FOREIGN KEY ("fiscalMonthId") REFERENCES "FiscalMonth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseRecognition" ADD CONSTRAINT "ExpenseRecognition_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseRecognition" ADD CONSTRAINT "ExpenseRecognition_businessId_receiptId_fkey" FOREIGN KEY ("businessId", "receiptId") REFERENCES "ReceiptDraft"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseRecognition" ADD CONSTRAINT "ExpenseRecognition_fiscalMonthId_fkey" FOREIGN KEY ("fiscalMonthId") REFERENCES "FiscalMonth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountingReviewAudit" ADD CONSTRAINT "AccountingReviewAudit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Application validators independently decode the bounded typed snapshots.
-- No original financial tables or rows are rewritten by this proposal.
ALTER TABLE "BankMovementReview" ADD CONSTRAINT "BankMovementReview_values_check" CHECK (COALESCE(
 "version" > 0 AND "bankTransactionId" > 0 AND "kind" IN ('UNREVIEWED','SALES_RECEIPT','POS_SETTLEMENT','OWNER_FUNDING','OWNER_WITHDRAWAL','INTERNAL_TRANSFER','OPERATING_PAYMENT','DEBT_RECEIPT','DEBT_REPAYMENT','TAX_PAYMENT','ASSET_PURCHASE','CUSTOMER_REFUND','SUPPLIER_REFUND','PERSONAL','OTHER')
 AND length("remark") <= 1000 AND "bankHash" ~ '^[a-f0-9]{64}$' AND length("updatedById") BETWEEN 1 AND 200
 AND jsonb_typeof(snapshot) = 'object' AND snapshot->>'schemaVersion' = '1'
 AND (snapshot->>'businessId')::integer = "businessId" AND (snapshot->>'id')::integer = "bankTransactionId",false));
ALTER TABLE "ReceiptDraft" ADD CONSTRAINT "ReceiptDraft_values_check" CHECK (COALESCE(
 "id"::uuid::text = "id" AND "version" > 0 AND status IN ('DRAFT','READY','POSTED')
 AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "payloadHash" ~ '^[a-f0-9]{64}$'
 AND length("createdById") BETWEEN 1 AND 200 AND length("updatedById") BETWEEN 1 AND 200
 AND jsonb_typeof(source) = 'object' AND source->>'schemaVersion' = '1' AND (source->>'businessId')::integer = "businessId"
 AND length(source->>'driveFileId') BETWEEN 1 AND 500
 AND jsonb_typeof(payload) = 'object' AND payload->>'schemaVersion' = '1'
 AND payload->>'currency' = 'THB' AND jsonb_typeof(payload->'items') = 'array' AND jsonb_array_length(payload->'items') <= 300
 AND octet_length(payload::text) <= 350000 AND octet_length(source::text) <= 100000,false));
ALTER TABLE "EvidenceMatchGroup" ADD CONSTRAINT "EvidenceMatchGroup_values_check" CHECK (COALESCE(
 "id"::uuid::text = "id" AND "version" > 0 AND status IN ('CONFIRMED','VOID') AND direction IN ('IN','OUT')
 AND "payloadHash" ~ '^[a-f0-9]{64}$' AND length("createdById") BETWEEN 1 AND 200
 AND ((status='CONFIRMED' AND "voidedAt" IS NULL AND "voidedById" IS NULL) OR (status='VOID' AND "voidedAt" IS NOT NULL AND length("voidedById") BETWEEN 1 AND 200))
 AND jsonb_typeof(snapshot) = 'object' AND snapshot->>'id' = id AND (snapshot->>'businessId')::integer = "businessId"
 AND snapshot->>'direction' = direction AND jsonb_typeof(snapshot->'banks') = 'array' AND jsonb_array_length(snapshot->'banks') BETWEEN 1 AND 50
 AND jsonb_typeof(snapshot->'documents') = 'array' AND jsonb_array_length(snapshot->'documents') BETWEEN 1 AND 50
 AND jsonb_typeof(snapshot->'adjustments') = 'array' AND jsonb_array_length(snapshot->'adjustments') <= 20,false));
ALTER TABLE "EvidenceBankAllocation" ADD CONSTRAINT "EvidenceBankAllocation_values_check" CHECK (
 "amountSatang" BETWEEN 1 AND 9999999900 AND "bankHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "EvidenceDocumentAllocation" ADD CONSTRAINT "EvidenceDocumentAllocation_values_check" CHECK (
 role IN ('INVOICE','PAYMENT_PROOF') AND "amountSatang" BETWEEN 1 AND 9999999900 AND "receiptHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "CostTargetState" ADD CONSTRAINT "CostTargetState_values_check" CHECK (
 source IN ('supplier','category') AND "sourceId" > 0 AND "fiscalMonthId" > 0 AND "version" > 0
 AND key = source || ':' || "sourceId"::text || ':' || "fiscalMonthId"::text
 AND "projectionHash" ~ '^[a-f0-9]{64}$' AND "totalSatang" BETWEEN 0 AND 9999999900
 AND "allocatedSatang" >= 0);
ALTER TABLE "ExpenseRecognition" ADD CONSTRAINT "ExpenseRecognition_values_check" CHECK (COALESCE(
 id::uuid::text = id AND "version" > 0 AND status IN ('APPROVED','VOID') AND mode IN ('LINK_EXISTING','ADD_NEW')
 AND "amountSatang" BETWEEN 1 AND 9999999900 AND "requestHash" ~ '^[a-f0-9]{64}$' AND "receiptHash" ~ '^[a-f0-9]{64}$'
 AND ("contentKey" IS NULL OR "contentKey" ~ '^[a-f0-9]{64}$')
 AND "outcomeHash" ~ '^[a-f0-9]{64}$' AND length("createdById") BETWEEN 1 AND 200
 AND ((status='APPROVED' AND "activeReceiptId" = "receiptId" AND "sourceKey" ~ '^[a-f0-9]{64}$' AND ("documentKey" IS NULL OR "documentKey" ~ '^[a-f0-9]{64}$') AND "voidedAt" IS NULL AND "voidedById" IS NULL)
 OR (status='VOID' AND "activeReceiptId" IS NULL AND "contentKey" IS NULL AND "sourceKey" IS NULL AND "documentKey" IS NULL AND "voidedAt" IS NOT NULL AND length("voidedById") BETWEEN 1 AND 200))
 AND jsonb_typeof(allocations) = 'array' AND jsonb_array_length(allocations) BETWEEN 1 AND 20
 AND jsonb_typeof(outcome) = 'object' AND outcome->>'schemaVersion' = '1'
 AND outcome->>'mode' = mode AND outcome->>'receiptId' = "receiptId" AND outcome->>'receiptHash' = "receiptHash"
 AND (outcome->>'fiscalMonthId')::integer = "fiscalMonthId" AND (outcome->>'amountSatang')::bigint = "amountSatang"
 AND outcome->'allocations' = allocations,false));
ALTER TABLE "AccountingReviewAudit" ADD CONSTRAINT "AccountingReviewAudit_values_check" CHECK (
 id::uuid::text = id AND "version" > 0 AND length("targetId") BETWEEN 1 AND 200
 AND action IN ('BANK_CLASSIFY','RECEIPT_CREATE','RECEIPT_EDIT','EVIDENCE_GROUP_CONFIRM','EVIDENCE_GROUP_VOID','EXPENSE_RECOGNIZE','COST_MANUAL_REBASE','EXPENSE_REVERSE','RECEIPT_ORIGINAL_DETACH')
 AND "payloadHash" ~ '^[a-f0-9]{64}$' AND length("actorId") BETWEEN 1 AND 200
 AND jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 350000);
