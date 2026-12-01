-- Drop the old combined "Haven't seen / not for me" tier. Migration 0040 turned every SKIP into NOT_SEEN; any SKIP left
-- (none should be) becomes NOT_SEEN here too. Postgres can't remove an enum value, so the type is made again without it.
UPDATE "MediaRankingEntry" SET "tier" = 'NOT_SEEN', "position" = NULL WHERE "tier" = 'SKIP';
ALTER TYPE "MediaTier" RENAME TO "MediaTier_old";
CREATE TYPE "MediaTier" AS ENUM ('LOVE', 'LIKE', 'OKAY', 'NOT_FOR_ME', 'NOT_SEEN', 'UNSORTED');
ALTER TABLE "MediaRankingEntry" ALTER COLUMN "tier" DROP DEFAULT;
ALTER TABLE "MediaRankingEntry" ALTER COLUMN "tier" TYPE "MediaTier" USING ("tier"::text::"MediaTier");
ALTER TABLE "MediaRankingEntry" ALTER COLUMN "tier" SET DEFAULT 'UNSORTED';
DROP TYPE "MediaTier_old";
