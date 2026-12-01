-- Media ranking, five tiers and the board (docs/domains/media.md). Safe before the deploy: the running code never
-- meets the new tiers (no row has them yet) and ignores the version.

-- AlterEnum
ALTER TYPE "MediaTier" ADD VALUE IF NOT EXISTS 'NOT_FOR_ME';
ALTER TYPE "MediaTier" ADD VALUE IF NOT EXISTS 'NOT_SEEN';

-- AlterTable
ALTER TABLE "MediaRanking" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

-- Tiers become bands: every ranking's active entries regrouped Love, Like, Fine, keeping their order within each tier,
-- with positions 0..n-1 and ratings to match (1500 + 24 per place above the last, as ratingsInOrder).
WITH ordered AS (
  SELECT "id",
         ROW_NUMBER() OVER (PARTITION BY "rankingId" ORDER BY CASE "tier" WHEN 'LOVE' THEN 0 WHEN 'LIKE' THEN 1 ELSE 2 END, "position" NULLS LAST, "createdAt", "id") - 1 AS pos,
         COUNT(*) OVER (PARTITION BY "rankingId") AS n
  FROM "MediaRankingEntry"
  WHERE "tier" IN ('LOVE', 'LIKE', 'OKAY')
)
UPDATE "MediaRankingEntry" AS e
SET "position" = o.pos, "rating" = 1500 + 24 * (o.n - 1 - o.pos), "updatedAt" = now()
FROM ordered AS o
WHERE e."id" = o."id";
