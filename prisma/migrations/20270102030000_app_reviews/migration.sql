-- CreateTable
CREATE TABLE "AppReview" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reviewerName" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "title" TEXT,
    "comment" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'WEB',
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppReview_isPublished_createdAt_idx" ON "AppReview"("isPublished", "createdAt");

-- CreateIndex
CREATE INDEX "AppReview_companyId_createdAt_idx" ON "AppReview"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "AppReview" ADD CONSTRAINT "AppReview_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
