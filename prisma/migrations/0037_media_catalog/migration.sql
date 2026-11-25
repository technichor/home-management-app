-- AlterTable
ALTER TABLE "MediaItem" ADD COLUMN     "addedManually" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "detailsFetchedAt" TIMESTAMP(3),
ADD COLUMN     "lastSeededAt" TIMESTAMP(3),
ADD COLUMN     "referenceScore" INTEGER;

-- CreateTable
CREATE TABLE "MediaCatalogState" (
    "type" "MediaType" NOT NULL,
    "targetSize" INTEGER NOT NULL DEFAULT 3000,
    "nextPage" INTEGER,
    "runStartedAt" TIMESTAMP(3),
    "lastRunFinishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaCatalogState_pkey" PRIMARY KEY ("type")
);

-- CreateIndex
CREATE INDEX "MediaItem_type_referenceScore_idx" ON "MediaItem"("type", "referenceScore");

