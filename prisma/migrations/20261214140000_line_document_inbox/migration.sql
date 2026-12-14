-- CreateTable
CREATE TABLE "LineInboxConnection" (
    "businessId" INTEGER NOT NULL,
    "secretCipher" TEXT,
    "tokenCipher" TEXT,
    "secretDigest" TEXT,
    "botUserId" TEXT,
    "botBasicId" TEXT,
    "botName" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "webEnabled" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "tokenCheckedAt" TIMESTAMP(3),
    "verifiedWebhookAt" TIMESTAMP(3),
    "lastReceivedAt" TIMESTAMP(3),
    "lastStoredAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineInboxConnection_pkey" PRIMARY KEY ("businessId")
);

-- CreateTable
CREATE TABLE "LineInboxGrant" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "label" TEXT,
    "webUserId" TEXT,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "notifications" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineInboxGrant_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "LineInboxChallenge" (
    "digest" TEXT NOT NULL,
    "businessId" INTEGER NOT NULL,
    "webUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineInboxChallenge_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "DocumentInbox" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "sourceGrantId" TEXT,
    "userGrantId" TEXT,
    "createdById" TEXT,
    "messageId" TEXT,
    "fileName" TEXT NOT NULL,
    "declaredBytes" INTEGER,
    "contentBytes" INTEGER,
    "mimeType" TEXT,
    "contentHash" TEXT,
    "canonicalHash" TEXT,
    "quarantineFileId" TEXT,
    "reservedFileId" TEXT,
    "duplicateOfId" TEXT,
    "scanState" TEXT NOT NULL DEFAULT 'PENDING',
    "scanVersion" TEXT,
    "scannedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "downloadAttempts" INTEGER NOT NULL DEFAULT 0,
    "scanAttempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "replyTokenCipher" TEXT,
    "replyExpiresAt" TIMESTAMP(3),
    "ackState" TEXT NOT NULL DEFAULT 'NONE',
    "ackFirstAttemptAt" TIMESTAMP(3),
    "ackAttempts" INTEGER NOT NULL DEFAULT 0,
    "resultState" TEXT NOT NULL DEFAULT 'NONE',
    "resultFirstAttemptAt" TIMESTAMP(3),
    "resultAttempts" INTEGER NOT NULL DEFAULT 0,
    "resultRetryKey" TEXT NOT NULL,
    "notificationAttempts" INTEGER NOT NULL DEFAULT 0,
    "notificationError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "DocumentInbox_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "LineInboxAudit" (
    "businessId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "targetId" TEXT,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineInboxAudit_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LineInboxConnection_secretDigest_key" ON "LineInboxConnection"("secretDigest");

-- CreateIndex
CREATE UNIQUE INDEX "LineInboxConnection_botUserId_key" ON "LineInboxConnection"("botUserId");

-- CreateIndex
CREATE UNIQUE INDEX "LineInboxGrant_businessId_type_sourceId_key" ON "LineInboxGrant"("businessId", "type", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "LineInboxGrant_businessId_type_webUserId_key" ON "LineInboxGrant"("businessId", "type", "webUserId");

-- CreateIndex
CREATE INDEX "LineInboxChallenge_businessId_webUserId_expiresAt_idx" ON "LineInboxChallenge"("businessId", "webUserId", "expiresAt");

-- CreateIndex
CREATE INDEX "DocumentInbox_status_nextAttemptAt_leaseUntil_idx" ON "DocumentInbox"("status", "nextAttemptAt", "leaseUntil");

-- CreateIndex
CREATE INDEX "DocumentInbox_businessId_contentHash_idx" ON "DocumentInbox"("businessId", "contentHash");

-- CreateIndex
CREATE INDEX "DocumentInbox_businessId_createdAt_idx" ON "DocumentInbox"("businessId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentInbox_businessId_eventKey_key" ON "DocumentInbox"("businessId", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentInbox_businessId_canonicalHash_key" ON "DocumentInbox"("businessId", "canonicalHash");

-- CreateIndex
CREATE INDEX "LineInboxAudit_businessId_createdAt_idx" ON "LineInboxAudit"("businessId", "createdAt");

-- AddForeignKey
ALTER TABLE "LineInboxConnection" ADD CONSTRAINT "LineInboxConnection_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineInboxGrant" ADD CONSTRAINT "LineInboxGrant_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "LineInboxConnection"("businessId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineInboxGrant" ADD CONSTRAINT "LineInboxGrant_webUserId_fkey" FOREIGN KEY ("webUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineInboxChallenge" ADD CONSTRAINT "LineInboxChallenge_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "LineInboxConnection"("businessId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineInboxChallenge" ADD CONSTRAINT "LineInboxChallenge_webUserId_fkey" FOREIGN KEY ("webUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "LineInboxConnection"("businessId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_businessId_sourceGrantId_fkey" FOREIGN KEY ("businessId", "sourceGrantId") REFERENCES "LineInboxGrant"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_businessId_userGrantId_fkey" FOREIGN KEY ("businessId", "userGrantId") REFERENCES "LineInboxGrant"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_businessId_duplicateOfId_fkey" FOREIGN KEY ("businessId", "duplicateOfId") REFERENCES "DocumentInbox"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "LineInboxAudit" ADD CONSTRAINT "LineInboxAudit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "LineInboxConnection"("businessId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Fail-closed metadata constraints. No existing records are rewritten.
ALTER TABLE "LineInboxConnection" ADD CONSTRAINT "LineInboxConnection_encrypted_check" CHECK (("secretCipher" IS NULL OR "secretCipher" ~ '^v1\.[a-zA-Z0-9_-]{1,40}\.') AND ("tokenCipher" IS NULL OR "tokenCipher" ~ '^v1\.[a-zA-Z0-9_-]{1,40}\.'));
ALTER TABLE "LineInboxConnection" ADD CONSTRAINT "LineInboxConnection_enabled_check" CHECK (NOT enabled OR ("secretCipher" IS NOT NULL AND "tokenCipher" IS NOT NULL AND "secretDigest" IS NOT NULL AND "secretDigest" ~ '^[a-f0-9]{64}$' AND "botUserId" IS NOT NULL AND "botUserId" ~* '^U[a-f0-9]{32}$' AND "botBasicId" IS NOT NULL AND "tokenCheckedAt" IS NOT NULL));
ALTER TABLE "LineInboxConnection" ADD CONSTRAINT "LineInboxConnection_revision_check" CHECK (revision > 0);
ALTER TABLE "LineInboxGrant" ADD CONSTRAINT "LineInboxGrant_source_check" CHECK ((type='USER' AND "sourceId" ~* '^U[a-f0-9]{32}$' AND "webUserId" IS NOT NULL) OR (type='GROUP' AND "sourceId" ~* '^C[a-f0-9]{32}$' AND "webUserId" IS NULL) OR (type='ROOM' AND "sourceId" ~* '^R[a-f0-9]{32}$' AND "webUserId" IS NULL));
ALTER TABLE "LineInboxGrant" ADD CONSTRAINT "LineInboxGrant_revision_check" CHECK (revision > 0 AND (NOT notifications OR approved) AND ("revokedAt" IS NULL OR NOT approved));
ALTER TABLE "LineInboxChallenge" ADD CONSTRAINT "LineInboxChallenge_expiry_check" CHECK (digest ~ '^[a-f0-9]{64}$' AND "expiresAt" > "createdAt" AND ("consumedAt" IS NULL OR "consumedAt" >= "createdAt"));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_origin_check" CHECK ((origin='WEB' AND "eventKey" LIKE 'WEB:%' AND "createdById" IS NOT NULL AND "messageId" IS NULL) OR (origin='LINE' AND "eventKey" ~ '^LINE:[a-f0-9]{64}$'));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_kind_check" CHECK (kind IN ('UNKNOWN','PAYMENT_SLIP','BANK_STATEMENT','RECEIPT','TAX_INVOICE','SUPPLIER_INVOICE','CREDIT_NOTE','POS_REPORT','DELIVERY_REPORT','INVENTORY_REPORT','COST_REPORT','OTHER','CONTROL'));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_status_check" CHECK (status IN ('UPLOADING','QUEUED','DOWNLOADING','QUARANTINED','PROCESSING','PENDING_REVIEW','DUPLICATE','UNSUPPORTED','FAILED','DENIED','CONTROL_DONE'));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_source_check" CHECK (origin<>'LINE' OR kind='CONTROL' OR ("sourceGrantId" IS NOT NULL AND "userGrantId" IS NOT NULL));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_file_check" CHECK (("contentBytes" IS NULL OR "contentBytes" BETWEEN 1 AND 20971520) AND ("declaredBytes" IS NULL OR "declaredBytes">=0) AND ("contentHash" IS NULL OR "contentHash" ~ '^[a-f0-9]{64}$') AND length("fileName") BETWEEN 1 AND 180);
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_lease_check" CHECK (("leaseToken" IS NULL)=("leaseUntil" IS NULL) AND revision>0 AND attempts>=0 AND "downloadAttempts">=0 AND "scanAttempts">=0 AND "notificationAttempts">=0 AND "ackAttempts">=0 AND "resultAttempts">=0);
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_scan_check" CHECK ("scanState" IN ('PENDING','CLEAN','INFECTED','UNAVAILABLE') AND ("scanState"<>'CLEAN' OR ("scannedAt" IS NOT NULL AND "scanVersion" IS NOT NULL)) AND (status<>'PENDING_REVIEW' OR ("scanState"='CLEAN' AND "quarantineFileId" IS NOT NULL AND "contentHash" IS NOT NULL)));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_duplicate_check" CHECK (status<>'DUPLICATE' OR ("duplicateOfId" IS NOT NULL AND "duplicateOfId"<>id AND "contentHash" IS NOT NULL));
ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_notification_check" CHECK ("ackState" IN ('NONE','PENDING','SENDING','SENT','RETRY','FAILED','UNKNOWN','SKIPPED') AND "resultState" IN ('NONE','PENDING','SENDING','SENT','RETRY','FAILED','UNKNOWN','SKIPPED'));

ALTER TABLE "DocumentInbox" ADD CONSTRAINT "DocumentInbox_canonical_check" CHECK ("canonicalHash" IS NULL OR ("contentHash" IS NOT NULL AND "canonicalHash" = "contentHash"));
