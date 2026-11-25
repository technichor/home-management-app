-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('MOVIE');

-- CreateEnum
CREATE TYPE "MediaPlatform" AS ENUM ('DISC', 'MOVIES_ANYWHERE', 'FANDANGO_AT_HOME', 'APPLE_TV', 'GOOGLE_TV', 'PRIME_VIDEO', 'OTHER');

-- CreateEnum
CREATE TYPE "MediaFormat" AS ENUM ('UHD_BLURAY', 'BLURAY', 'DVD', 'DIGITAL');

-- CreateEnum
CREATE TYPE "MediaTier" AS ENUM ('LOVE', 'LIKE', 'OKAY', 'SKIP', 'UNSORTED');

-- CreateEnum
CREATE TYPE "MediaOwnershipStatus" AS ENUM ('OWNED', 'NOT_OWNED');

-- CreateEnum
CREATE TYPE "MediaChangeSource" AS ENUM ('MANUAL', 'IMPORT');

-- CreateTable
CREATE TABLE "MediaItem" (
    "id" TEXT NOT NULL,
    "type" "MediaType" NOT NULL,
    "tmdbId" INTEGER,
    "imdbId" TEXT,
    "title" TEXT NOT NULL,
    "year" INTEGER,
    "posterPath" TEXT,
    "catalogRank" INTEGER,
    "retiredAt" TIMESTAMP(3),
    "runtimeMin" INTEGER,
    "genres" TEXT[],
    "tmdbVoteCount" INTEGER,
    "tmdbVoteAverage" DOUBLE PRECISION,
    "rtCriticScore" INTEGER,
    "metascore" INTEGER,
    "imdbRating" DOUBLE PRECISION,
    "ratingsFetchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaUserSettings" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "enabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaUserSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaRanking" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mediaType" "MediaType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaRanking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaRankingEntry" (
    "id" TEXT NOT NULL,
    "rankingId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "position" INTEGER,
    "rating" DOUBLE PRECISION NOT NULL DEFAULT 1500,
    "comparisonCount" INTEGER NOT NULL DEFAULT 0,
    "tier" "MediaTier" NOT NULL DEFAULT 'UNSORTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaRankingEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaOwnership" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "status" "MediaOwnershipStatus" NOT NULL,
    "ownedOn" "MediaPlatform"[],
    "bestFormat" "MediaFormat",
    "source" "MediaChangeSource" NOT NULL,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaOwnership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaOwnershipImport" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "mediaType" "MediaType" NOT NULL,
    "byUserId" TEXT,
    "fileName" TEXT NOT NULL,
    "ownedCount" INTEGER NOT NULL,
    "changedCount" INTEGER NOT NULL,
    "notOwnedCount" INTEGER NOT NULL,
    "unchangedCount" INTEGER NOT NULL,
    "notInCatalogCount" INTEGER NOT NULL,
    "invalidCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaOwnershipImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MediaItem_type_catalogRank_idx" ON "MediaItem"("type", "catalogRank");

-- CreateIndex
CREATE INDEX "MediaItem_imdbId_idx" ON "MediaItem"("imdbId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaItem_type_tmdbId_key" ON "MediaItem"("type", "tmdbId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaUserSettings_userId_key" ON "MediaUserSettings"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaRanking_userId_mediaType_key" ON "MediaRanking"("userId", "mediaType");

-- CreateIndex
CREATE INDEX "MediaRankingEntry_rankingId_position_idx" ON "MediaRankingEntry"("rankingId", "position");

-- CreateIndex
CREATE INDEX "MediaRankingEntry_itemId_idx" ON "MediaRankingEntry"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaRankingEntry_rankingId_itemId_key" ON "MediaRankingEntry"("rankingId", "itemId");

-- CreateIndex
CREATE INDEX "MediaOwnership_itemId_idx" ON "MediaOwnership"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaOwnership_householdId_itemId_key" ON "MediaOwnership"("householdId", "itemId");

-- CreateIndex
CREATE INDEX "MediaOwnershipImport_householdId_mediaType_createdAt_idx" ON "MediaOwnershipImport"("householdId", "mediaType", "createdAt");

-- AddForeignKey
ALTER TABLE "MediaUserSettings" ADD CONSTRAINT "MediaUserSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaRanking" ADD CONSTRAINT "MediaRanking_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaRankingEntry" ADD CONSTRAINT "MediaRankingEntry_rankingId_fkey" FOREIGN KEY ("rankingId") REFERENCES "MediaRanking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaRankingEntry" ADD CONSTRAINT "MediaRankingEntry_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "MediaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaOwnership" ADD CONSTRAINT "MediaOwnership_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaOwnership" ADD CONSTRAINT "MediaOwnership_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "MediaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaOwnership" ADD CONSTRAINT "MediaOwnership_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaOwnershipImport" ADD CONSTRAINT "MediaOwnershipImport_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaOwnershipImport" ADD CONSTRAINT "MediaOwnershipImport_byUserId_fkey" FOREIGN KEY ("byUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

