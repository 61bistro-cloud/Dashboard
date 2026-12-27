-- CreateTable
CREATE TABLE "FinancialPlanVersion" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" TEXT NOT NULL,
    "businessType" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "fixedSatang" BIGINT NOT NULL,
    "contributionNumerator" BIGINT NOT NULL,
    "contributionDenominator" BIGINT NOT NULL,
    "profitGoalSatang" BIGINT NOT NULL,
    "config" JSONB NOT NULL,
    "requestKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "FinancialPlanVersion_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "CashPositionReview" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "asOfDate" TEXT NOT NULL,
    "inputFingerprint" TEXT NOT NULL,
    "assetsSatang" BIGINT NOT NULL,
    "liabilitiesSatang" BIGINT NOT NULL,
    "taxReserveSatang" BIGINT NOT NULL,
    "workingBufferSatang" BIGINT NOT NULL,
    "withdrawableSatang" BIGINT NOT NULL,
    "shortfallSatang" BIGINT NOT NULL,
    "config" JSONB NOT NULL,
    "accountSnapshot" JSONB NOT NULL,
    "requestKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "CashPositionReview_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "FinancialAudit" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "planVersionId" TEXT,
    "cashReviewId" TEXT,
    "version" INTEGER NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT NOT NULL,

    CONSTRAINT "FinancialAudit_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "FinancialPlanVersion_businessId_effectiveFrom_version_idx" ON "FinancialPlanVersion"("businessId", "effectiveFrom", "version");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialPlanVersion_businessId_version_key" ON "FinancialPlanVersion"("businessId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialPlanVersion_businessId_requestKey_key" ON "FinancialPlanVersion"("businessId", "requestKey");

-- CreateIndex
CREATE INDEX "CashPositionReview_businessId_asOfDate_version_idx" ON "CashPositionReview"("businessId", "asOfDate", "version");

-- CreateIndex
CREATE UNIQUE INDEX "CashPositionReview_businessId_version_key" ON "CashPositionReview"("businessId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "CashPositionReview_businessId_requestKey_key" ON "CashPositionReview"("businessId", "requestKey");

-- CreateIndex
CREATE INDEX "FinancialAudit_businessId_createdAt_idx" ON "FinancialAudit"("businessId", "createdAt");

-- AddForeignKey
ALTER TABLE "FinancialPlanVersion" ADD CONSTRAINT "FinancialPlanVersion_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashPositionReview" ADD CONSTRAINT "CashPositionReview_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialAudit" ADD CONSTRAINT "FinancialAudit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FinancialAudit" ADD CONSTRAINT "FinancialAudit_businessId_planVersionId_fkey" FOREIGN KEY ("businessId", "planVersionId") REFERENCES "FinancialPlanVersion"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FinancialAudit" ADD CONSTRAINT "FinancialAudit_businessId_cashReviewId_fkey" FOREIGN KEY ("businessId", "cashReviewId") REFERENCES "CashPositionReview"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Validation applies only to the three new tables. No existing rows are updated.
ALTER TABLE "FinancialPlanVersion" ADD CONSTRAINT "FinancialPlanVersion_values_check" CHECK (
  "version" > 0
  AND "id"::uuid::text = "id" AND "requestKey"::uuid::text = "requestKey"
  AND "payloadHash" ~ '^[a-f0-9]{64}$' AND length("createdById") BETWEEN 1 AND 200
  AND "effectiveFrom" ~ '^[0-9]{4}-[0-9]{2}-01$'
  AND "effectiveFrom" >= '1900-01-01' AND "effectiveFrom"::date::text = "effectiveFrom"
  AND "businessType" IN ('RESTAURANT','CAFE','RETAIL','SERVICE','OTHER')
  AND "mode" IN ('PERCENT','MENU')
  AND "fixedSatang" BETWEEN 0 AND 9999999999
  AND "profitGoalSatang" BETWEEN 0 AND 9999999999
  AND "contributionDenominator" BETWEEN 1 AND 99999999990000
  AND "contributionNumerator" BETWEEN -99999999990000 AND "contributionDenominator"
  AND jsonb_typeof("config") = 'object'
  AND "config" ?& ARRAY['schemaVersion','businessType','mode','fixed','rates','menus','openWeekdays','closedDates','extraOpenDates','profitGoal','costsConfirmed']
  AND "config"->'schemaVersion' = '1'::jsonb
  AND "config"->'costsConfirmed' = 'true'::jsonb
  AND "config"->>'businessType' = "businessType" AND "config"->>'mode' = "mode"
);

ALTER TABLE "CashPositionReview" ADD CONSTRAINT "CashPositionReview_values_check" CHECK (
  "version" > 0
  AND "id"::uuid::text = "id" AND "requestKey"::uuid::text = "requestKey"
  AND "payloadHash" ~ '^[a-f0-9]{64}$' AND "inputFingerprint" ~ '^[a-f0-9]{64}$'
  AND length("createdById") BETWEEN 1 AND 200
  AND "asOfDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  AND "asOfDate" >= '1900-01-01' AND "asOfDate"::date::text = "asOfDate"
  AND "asOfDate"::date <= ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Bangkok')::date
  AND "assetsSatang" BETWEEN -6000000000000 AND 6000000000000
  AND "liabilitiesSatang" BETWEEN 0 AND 6000000000000
  AND "taxReserveSatang" BETWEEN 0 AND 9999999999
  AND "workingBufferSatang" BETWEEN 0 AND 9999999999
  AND "withdrawableSatang" = GREATEST(0::numeric, "assetsSatang"::numeric - "liabilitiesSatang"::numeric - "taxReserveSatang" - "workingBufferSatang")
  AND "shortfallSatang" = GREATEST(0::numeric, "liabilitiesSatang"::numeric + "taxReserveSatang" + "workingBufferSatang" - "assetsSatang"::numeric)
  AND jsonb_typeof("config") = 'object'
  AND "config" ?& ARRAY['schemaVersion','accounts','physicalCash','obligations','taxReserve','workingBuffer','assetsComplete','liabilitiesComplete','statementCoverageChecked']
  AND jsonb_typeof("accountSnapshot") = 'array'
  AND "config"->'schemaVersion' = '1'::jsonb
  AND "config"->'assetsComplete' = 'true'::jsonb
  AND "config"->'liabilitiesComplete' = 'true'::jsonb
  AND "config"->'statementCoverageChecked' = 'true'::jsonb
);

ALTER TABLE "FinancialAudit" ADD CONSTRAINT "FinancialAudit_values_check" CHECK (
  "id"::uuid::text = "id" AND "targetId"::uuid::text = "targetId"
  AND "action" IN ('PLAN_CREATE','CASH_REVIEW_CREATE') AND "version" > 0
  AND (("action" = 'PLAN_CREATE' AND "planVersionId" IS NOT NULL AND "planVersionId" = "targetId" AND "cashReviewId" IS NULL)
    OR ("action" = 'CASH_REVIEW_CREATE' AND "cashReviewId" IS NOT NULL AND "cashReviewId" = "targetId" AND "planVersionId" IS NULL))
  AND "payloadHash" ~ '^[a-f0-9]{64}$' AND length("actorId") BETWEEN 1 AND 200
);

