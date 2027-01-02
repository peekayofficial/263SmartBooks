-- AlterTable
ALTER TABLE "PosSale" ADD COLUMN     "termsSnapshot" TEXT;

-- CreateTable
CREATE TABLE "CompanyTerm" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isSystemDefault" BOOLEAN NOT NULL DEFAULT false,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyTerm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentGenerationLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "transactionType" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "posSaleId" TEXT,
    "salesDocumentId" TEXT,
    "docNumber" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "customerId" TEXT,
    "format" TEXT NOT NULL,
    "isReprint" BOOLEAN NOT NULL DEFAULT false,
    "generatedByUserId" TEXT,
    "generatedByName" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentGenerationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyTerm_companyId_sortOrder_idx" ON "CompanyTerm"("companyId", "sortOrder");

-- CreateIndex
CREATE INDEX "DocumentGenerationLog_companyId_generatedAt_idx" ON "DocumentGenerationLog"("companyId", "generatedAt");

-- CreateIndex
CREATE INDEX "DocumentGenerationLog_companyId_docNumber_idx" ON "DocumentGenerationLog"("companyId", "docNumber");

-- CreateIndex
CREATE INDEX "DocumentGenerationLog_transactionId_idx" ON "DocumentGenerationLog"("transactionId");

-- AddForeignKey
ALTER TABLE "CompanyTerm" ADD CONSTRAINT "CompanyTerm_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentGenerationLog" ADD CONSTRAINT "DocumentGenerationLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
