-- CreateTable
CREATE TABLE "RevenueSourceRule" (
    "businessId" INTEGER NOT NULL,
    "fiscalMonthId" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT NOT NULL,

    CONSTRAINT "RevenueSourceRule_pkey" PRIMARY KEY ("businessId","fiscalMonthId")
);

-- CreateTable
CREATE TABLE "ManualSale" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "fiscalMonthId" INTEGER NOT NULL,
    "saleDate" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "netSatang" BIGINT NOT NULL,
    "vatSatang" BIGINT NOT NULL DEFAULT 0,
    "totalSatang" BIGINT NOT NULL,
    "creationKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,

    CONSTRAINT "ManualSale_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "RevenueReceipt" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "bankTransactionId" INTEGER,
    "bankOrigin" BOOLEAN NOT NULL DEFAULT false,
    "receivedDate" TEXT NOT NULL,
    "amountSatang" BIGINT NOT NULL,
    "deductionSatang" BIGINT NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "creationKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,

    CONSTRAINT "RevenueReceipt_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "ManualSale_businessId_saleDate_idx" ON "ManualSale"("businessId", "saleDate");

-- CreateIndex
CREATE INDEX "ManualSale_businessId_fiscalMonthId_idx" ON "ManualSale"("businessId", "fiscalMonthId");

-- CreateIndex
CREATE INDEX "RevenueReceipt_businessId_saleId_idx" ON "RevenueReceipt"("businessId", "saleId");

-- CreateIndex
CREATE INDEX "RevenueReceipt_businessId_bankTransactionId_idx" ON "RevenueReceipt"("businessId", "bankTransactionId");

-- CreateIndex
CREATE INDEX "RevenueReceipt_businessId_receivedDate_idx" ON "RevenueReceipt"("businessId", "receivedDate");

-- CreateIndex
CREATE UNIQUE INDEX "BankTransaction_businessId_id_key" ON "BankTransaction"("businessId", "id");

-- AddForeignKey
ALTER TABLE "RevenueSourceRule" ADD CONSTRAINT "RevenueSourceRule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevenueSourceRule" ADD CONSTRAINT "RevenueSourceRule_fiscalMonthId_fkey" FOREIGN KEY ("fiscalMonthId") REFERENCES "FiscalMonth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManualSale" ADD CONSTRAINT "ManualSale_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManualSale" ADD CONSTRAINT "ManualSale_fiscalMonthId_fkey" FOREIGN KEY ("fiscalMonthId") REFERENCES "FiscalMonth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT "RevenueReceipt_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT "RevenueReceipt_businessId_saleId_fkey" FOREIGN KEY ("businessId", "saleId") REFERENCES "ManualSale"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT "RevenueReceipt_businessId_bankTransactionId_fkey" FOREIGN KEY ("businessId", "bankTransactionId") REFERENCES "BankTransaction"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- New ledger amounts remain integer satang; no historical financial rows are rewritten.
ALTER TABLE "RevenueSourceRule" ADD CONSTRAINT "RevenueSourceRule_source_check" CHECK ("source" IN ('POS','MANUAL'));
ALTER TABLE "ManualSale" ADD CONSTRAINT "ManualSale_amount_check" CHECK ("netSatang" > 0 AND "vatSatang" >= 0 AND "totalSatang" = "netSatang" + "vatSatang" AND "totalSatang" <= 9999999999);
ALTER TABLE "ManualSale" ADD CONSTRAINT "ManualSale_channel_check" CHECK ("channel" IN ('CASH','TRANSFER','DELIVERY','OTHER'));
ALTER TABLE "ManualSale" ADD CONSTRAINT "ManualSale_date_check" CHECK ("saleDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "saleDate"::date::text = "saleDate");
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT "RevenueReceipt_amount_check" CHECK ("amountSatang" >= 0 AND "deductionSatang" >= 0 AND "amountSatang" + "deductionSatang" > 0 AND "amountSatang" + "deductionSatang" <= 9999999999);
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT "RevenueReceipt_method_check" CHECK ("method" IN ('CASH','TRANSFER','DELIVERY','OTHER'));
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT "RevenueReceipt_date_check" CHECK ("receivedDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "receivedDate"::date::text = "receivedDate");
