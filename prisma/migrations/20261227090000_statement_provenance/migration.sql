-- CreateTable
CREATE TABLE "StatementImportBatch" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "accountId" INTEGER NOT NULL,
    "fiscalMonthId" INTEGER NOT NULL,
    "bank" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "fileBytes" INTEGER NOT NULL,
    "parserVersion" INTEGER NOT NULL,
    "manifest" JSONB NOT NULL,
    "manifestHash" TEXT NOT NULL,
    "accountFingerprint" TEXT NOT NULL,
    "openingFingerprint" TEXT NOT NULL,
    "accountSnapshot" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "totalRows" INTEGER NOT NULL,
    "selectedCount" INTEGER NOT NULL DEFAULT 0,
    "insertedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "excludedCount" INTEGER NOT NULL DEFAULT 0,
    "openingApplied" BOOLEAN NOT NULL DEFAULT false,
    "commitHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "committedAt" TIMESTAMP(3),
    "committedById" TEXT,

    CONSTRAINT "StatementImportBatch_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "StatementImportRow" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "bankTransactionId" INTEGER NOT NULL,
    "sourceIndex" INTEGER NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "originalRow" JSONB NOT NULL,
    "importedRow" JSONB NOT NULL,
    "adjusted" BOOLEAN NOT NULL,

    CONSTRAINT "StatementImportRow_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "StatementImportBatch_businessId_fiscalMonthId_accountId_cre_idx" ON "StatementImportBatch"("businessId", "fiscalMonthId", "accountId", "createdAt");

-- CreateIndex
CREATE INDEX "StatementImportBatch_businessId_fileHash_idx" ON "StatementImportBatch"("businessId", "fileHash");

-- CreateIndex
CREATE UNIQUE INDEX "StatementImportRow_businessId_sourceKey_key" ON "StatementImportRow"("businessId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "StatementImportRow_businessId_bankTransactionId_key" ON "StatementImportRow"("businessId", "bankTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "StatementImportRow_businessId_batchId_sourceIndex_key" ON "StatementImportRow"("businessId", "batchId", "sourceIndex");

-- CreateIndex
CREATE UNIQUE INDEX "BankAccount_businessId_id_key" ON "BankAccount"("businessId", "id");

-- AddForeignKey
ALTER TABLE "StatementImportBatch" ADD CONSTRAINT "StatementImportBatch_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StatementImportBatch" ADD CONSTRAINT "StatementImportBatch_businessId_accountId_fkey" FOREIGN KEY ("businessId", "accountId") REFERENCES "BankAccount"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StatementImportBatch" ADD CONSTRAINT "StatementImportBatch_fiscalMonthId_fkey" FOREIGN KEY ("fiscalMonthId") REFERENCES "FiscalMonth"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StatementImportRow" ADD CONSTRAINT "StatementImportRow_businessId_batchId_fkey" FOREIGN KEY ("businessId", "batchId") REFERENCES "StatementImportBatch"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StatementImportRow" ADD CONSTRAINT "StatementImportRow_businessId_bankTransactionId_fkey" FOREIGN KEY ("businessId", "bankTransactionId") REFERENCES "BankTransaction"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Additive constraints only: no existing bank, sales or cost row is rewritten.
ALTER TABLE "StatementImportBatch" ADD CONSTRAINT "StatementImportBatch_values_check" CHECK (
  "id"::uuid::text = "id"
  AND "bank" IN ('KBANK','SCB','BAY','KTB','BBL')
  AND length("fileName") BETWEEN 1 AND 240
  AND "fileBytes" BETWEEN 1 AND 20971520 AND "parserVersion" = 1
  AND "fileHash" ~ '^[a-f0-9]{64}$' AND "manifestHash" ~ '^[a-f0-9]{64}$'
  AND "accountFingerprint" ~ '^[a-f0-9]{64}$' AND "openingFingerprint" ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof("manifest") = 'object'
  AND "manifest" ?& ARRAY['schemaVersion','calendarMonth','rows','openingBalance']
  AND "manifest"->'schemaVersion' = '1'::jsonb
  AND jsonb_typeof("manifest"->'rows') = 'array'
  AND jsonb_array_length("manifest"->'rows') = "totalRows"
  AND "totalRows" BETWEEN 1 AND 10000
  AND jsonb_typeof("accountSnapshot") = 'object'
  AND "accountSnapshot" ?& ARRAY['id','code','name','accountType','active']
  AND ("accountSnapshot"->>'id')::integer = "accountId"
  AND length("createdById") BETWEEN 1 AND 200
  AND (
    ("status" = 'DRAFT' AND "selectedCount" = 0 AND "insertedCount" = 0 AND "skippedCount" = 0 AND "excludedCount" = 0
      AND "openingApplied" = false AND "commitHash" IS NULL AND "committedAt" IS NULL AND "committedById" IS NULL)
    OR
    ("status" = 'COMMITTED' AND "selectedCount" BETWEEN 1 AND "totalRows"
      AND "insertedCount" >= 0 AND "skippedCount" >= 0 AND "excludedCount" >= 0
      AND "insertedCount" + "skippedCount" = "selectedCount" AND "excludedCount" + "selectedCount" = "totalRows"
      AND "commitHash" IS NOT NULL AND "commitHash" ~ '^[a-f0-9]{64}$'
      AND "committedAt" IS NOT NULL AND "committedAt" >= "createdAt"
      AND "committedById" IS NOT NULL AND length("committedById") BETWEEN 1 AND 200)
  )
);

ALTER TABLE "StatementImportRow" ADD CONSTRAINT "StatementImportRow_values_check" CHECK (
  "id"::uuid::text = "id" AND "batchId"::uuid::text = "batchId"
  AND "sourceIndex" BETWEEN 0 AND 9999 AND "sourceKey" ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof("originalRow") = 'object' AND jsonb_typeof("importedRow") = 'object'
  AND "originalRow" ?& ARRAY['idx','date','time','description','deposit','withdraw','balance','channel']
  AND ("originalRow"->>'idx')::integer = "sourceIndex"
  AND "importedRow" ?& ARRAY['date','time','description','deposit','withdraw','balance','channel']
);
