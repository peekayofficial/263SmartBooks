-- AlterEnum
ALTER TYPE "SalesDocStatus" ADD VALUE 'PARTIALLY_CONVERTED';

-- AlterEnum
ALTER TYPE "SalesDocType" ADD VALUE 'SALES_RETURN';

-- AlterTable
ALTER TABLE "SalesDocumentLine" ADD COLUMN     "invoicedQty" DECIMAL(18,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "DocumentNumberReservation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "padding" INTEGER NOT NULL DEFAULT 5,
    "startNumber" INTEGER NOT NULL,
    "endNumber" INTEGER NOT NULL,
    "nextNumber" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentNumberReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailDeliveryLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "entityId" TEXT,
    "docNumber" TEXT,
    "recipientEmail" TEXT NOT NULL,
    "ccEmails" TEXT,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "provider" TEXT,
    "attachmentFilename" TEXT,
    "attachmentSizeBytes" INTEGER,
    "errorMessage" TEXT,
    "sentByUserId" TEXT,
    "sentByName" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailDeliveryLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocumentNumberReservation_companyId_deviceId_docType_status_idx" ON "DocumentNumberReservation"("companyId", "deviceId", "docType", "status");

-- CreateIndex
CREATE INDEX "DocumentNumberReservation_companyId_docType_startNumber_idx" ON "DocumentNumberReservation"("companyId", "docType", "startNumber");

-- CreateIndex
CREATE INDEX "EmailDeliveryLog_companyId_docType_createdAt_idx" ON "EmailDeliveryLog"("companyId", "docType", "createdAt");

-- CreateIndex
CREATE INDEX "EmailDeliveryLog_companyId_entityId_idx" ON "EmailDeliveryLog"("companyId", "entityId");

-- CreateIndex
CREATE INDEX "EmailDeliveryLog_companyId_status_idx" ON "EmailDeliveryLog"("companyId", "status");

-- CreateIndex
CREATE INDEX "DocumentSequence_companyId_docType_updatedAt_idx" ON "DocumentSequence"("companyId", "docType", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalesDocument_companyId_docType_docNumber_key" ON "SalesDocument"("companyId", "docType", "docNumber");

-- AddForeignKey
ALTER TABLE "DocumentNumberReservation" ADD CONSTRAINT "DocumentNumberReservation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentNumberReservation" ADD CONSTRAINT "DocumentNumberReservation_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "RegisteredDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailDeliveryLog" ADD CONSTRAINT "EmailDeliveryLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
