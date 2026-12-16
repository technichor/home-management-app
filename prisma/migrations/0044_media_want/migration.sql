-- CreateTable
CREATE TABLE "MediaWant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaWant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MediaWant_itemId_idx" ON "MediaWant"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaWant_userId_itemId_key" ON "MediaWant"("userId", "itemId");

-- AddForeignKey
ALTER TABLE "MediaWant" ADD CONSTRAINT "MediaWant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaWant" ADD CONSTRAINT "MediaWant_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "MediaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

